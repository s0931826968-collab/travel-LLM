import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { embed } from "./embeddings.js";
import { buildBm25, type Bm25Index } from "./keywordSearch.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";
import { AUDIENCES, CATEGORIES, CONTINENTS, REGIONS, labelOf, placeOf } from "../shared/taxonomy.js";

const log = childLogger("rag");

export const DestinationSchema = z.object({
  name: z.string().min(1),
  country: z.string().min(1),
  city: z.string().min(1),
  tags: z.array(z.string()).default([]),
  bestSeason: z.string().default(""),
  budget: z.string().default(""),
  description: z.string().min(1),
  tips: z.array(z.string()).default([]),
  // ---- v2 欄位（皆為選填，舊資料缺少時使用預設值） ----
  /** 適合前往的月份 1–12 */
  months: z.array(z.number().int().min(1).max(12)).default([]),
  /** 建議停留天數 */
  days: z.object({ min: z.number().int().min(1), max: z.number().int().min(1) }).nullable().default(null),
  /** 適合族群 id，見 shared/taxonomy.js */
  audiences: z.array(z.string()).default([]),
  /** 旅遊主題 id，見 shared/taxonomy.js */
  categories: z.array(z.string()).default([]),
  /** 必吃美食（僅收錄資料中明確提到的） */
  foods: z.array(z.string()).default([]),
  /** 座標，來源必須是可信的地理資料（例如 OpenStreetMap） */
  location: z
    .object({
      lat: z.number(),
      lng: z.number(),
      displayName: z.string().optional(),
      source: z.string(),
      sourceUrl: z.string().optional(),
    })
    .nullable()
    .default(null),
  /** 代表照片，需記錄作者與授權 */
  image: z
    .object({ url: z.string(), credit: z.string(), license: z.string(), sourceUrl: z.string() })
    .nullable()
    .default(null),
  // ---- v4 欄位：首頁精選（由管理後台設定） ----
  /** 是否放在首頁「精選目的地」 */
  featured: z.boolean().default(false),
  /** 精選排序，數字小的在前 */
  featuredOrder: z.number().int().nullable().default(null),
});
export type Destination = z.infer<typeof DestinationSchema>;

/** 前端 / API 不需要的內部欄位 */
const PUBLIC_FIELDS = Object.keys(DestinationSchema.shape);

export interface RetrievedDoc extends Destination {
  id: string;
  distance: number;
}

/** 把一筆景點資料組成要拿去做 embedding / 給 LLM 看的文字 */
function placeLine(country: string): string {
  const { continent, region } = placeOf(country);
  return continent && region ? `地區：${continent.label}・${region.label}` : "";
}

export function toDocumentText(d: Destination): string {
  return [
    `景點：${d.name}（${d.country}・${d.city}）`,
    placeLine(d.country),
    d.tags.length ? `標籤：${d.tags.join("、")}` : "",
    d.categories.length ? `主題：${d.categories.map((c) => labelOf(CATEGORIES, c)).join("、")}` : "",
    d.audiences.length ? `適合：${d.audiences.map((a) => labelOf(AUDIENCES, a)).join("、")}` : "",
    d.bestSeason ? `最佳季節：${d.bestSeason}` : "",
    d.months.length ? `適合月份：${d.months.join("、")} 月` : "",
    d.days ? `建議天數：${d.days.min === d.days.max ? d.days.min : `${d.days.min}–${d.days.max}`} 天` : "",
    d.budget ? `預算：${d.budget}` : "",
    `介紹：${d.description}`,
    d.foods.length ? `必吃：${d.foods.join("、")}` : "",
    d.tips.length ? `小提醒：${d.tips.join("；")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const destinations = () => db.collection(COLLECTIONS.destinations);

/**
 * 新增（或用 id 更新）一筆景點，並重新產生向量。
 * 使用 merge，不會刪除文件中其他既有欄位。
 */
/**
 * 查詢座標與照片用的關鍵字（只給 npm run enrich 使用，不會出現在公開 API）
 *  - geoQuery：OpenStreetMap Nominatim 的查詢字串
 *  - wikiTitle / wikiTitleEn：取代表照片的中文／英文維基百科條目
 *  - wikidata：一鍵匯入時對應的 Wikidata 項目（例如 Q83101），用來避免重複匯入
 */
export const LookupSchema = z.object({
  geoQuery: z.string().optional(),
  wikiTitle: z.string().optional(),
  wikiTitleEn: z.string().optional(),
  wikidata: z.string().regex(/^Q\d+$/).optional(),
});
export type Lookup = z.infer<typeof LookupSchema>;
/** 移除沒有值的欄位（Firestore 不接受 undefined） */
export const cleanLookup = (l: Lookup): Lookup => Object.fromEntries(Object.entries(LookupSchema.parse(l)).filter(([, v]) => v));

export async function upsertDestination(input: Destination, id?: string, lookup?: Lookup): Promise<string> {
  const d = DestinationSchema.parse(input);
  const text = toDocumentText(d);
  const vector = await embed(text, "document");
  const ref = id ? destinations().doc(id) : destinations().doc();
  await ref.set(
    {
      ...d,
      text,
      embedding: FieldValue.vector(vector),
      embeddingModel: config.embeddingModel,
      ...(lookup ? { lookup: cleanLookup(lookup) } : {}),
      schemaVersion: 3,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  log.info({ id: ref.id, name: d.name }, "Destination upserted");
  return ref.id;
}

/** RAG 檢索：用 Firestore 向量搜尋找出最相近的景點 */
/* ------------------------------------------------------------------ */
/* 混合檢索：向量相似度 + 地區範圍 + 關鍵字加權                          */
/* 小型 embedding 模型對「北歐＋極光」這類組合查詢不夠敏感，因此：        */
/*  1. 問題提到洲／區域／國家時，只保留該範圍內的景點                     */
/*  2. 標籤、主題、族群的關鍵字命中時加分，再重新排序                     */
/* ------------------------------------------------------------------ */

/** 主題與族群的同義詞（用來比對使用者的問題） */
const CATEGORY_WORDS: Record<string, string[]> = {
  island: ["海島", "海灘", "沙灘", "浮潛", "潛水", "海邊", "度假"],
  nature: ["自然", "風景", "國家公園", "山", "湖", "峽谷", "峽灣", "瀑布"],
  culture: ["古城", "古鎮", "文化", "歷史", "古蹟", "寺", "世界遺產", "博物館", "美術館", "城堡"],
  food: ["美食", "小吃", "好吃", "料理"],
  shopping: ["購物", "逛街", "免稅"],
  onsen: ["溫泉"],
  family: ["親子", "小孩", "家庭", "孩子", "樂園"],
  snow: ["滑雪", "雪景", "賞雪", "極光", "冰雪"],
  flowers: ["賞花", "賞楓", "櫻花", "楓葉", "花海", "薰衣草", "油菜花", "紅葉"],
  adventure: ["冒險", "健行", "登山", "戶外", "徒步"],
  city: ["城市", "都市", "夜景", "購物"],
};
const AUDIENCE_WORDS: Record<string, string[]> = {
  couple: ["情侶", "蜜月", "浪漫", "兩人"],
  family: ["親子", "家庭", "小孩", "長輩"],
  solo: ["一個人", "獨旅", "獨自", "自助"],
  friends: ["朋友", "閨蜜", "同學"],
};
const CHEAP_WORDS = ["便宜", "省錢", "平價", "預算不高", "預算有限", "小資", "窮遊", "經濟"];
const LUXURY_WORDS = ["奢華", "豪華", "高級", "預算充足", "預算不是問題"];
const REGION_ALIASES: Record<string, string[]> = { "north-america": ["北美"] };

/** 找出問題中提到的地區，回傳允許的國家清單（沒有提到則為 null） */
export function scopeCountries(query: string): string[] | null {
  const out = new Set<string>();
  for (const c of CONTINENTS) if (query.includes(c.label)) c.regions.forEach((r) => r.countries.forEach((x) => out.add(x)));
  for (const r of REGIONS) if ([r.label, ...(REGION_ALIASES[r.id] ?? [])].some((w) => query.includes(w))) r.countries.forEach((x) => out.add(x));
  for (const r of REGIONS) for (const x of r.countries) if (query.includes(x)) out.add(x);
  return out.size ? [...out] : null;
}

/** 關鍵字加權：問題中出現景點的標籤、名稱、城市、主題或族群同義詞時加分 */
export function keywordBoost(query: string, d: Destination): number {
  let score = 0;
  for (const t of [...d.tags, d.name, d.city]) if (t && t.length >= 2 && query.includes(t)) score += 0.08;
  for (const c of d.categories) if ((CATEGORY_WORDS[c] ?? []).some((w) => query.includes(w))) score += 0.05;
  for (const a of d.audiences) if ((AUDIENCE_WORDS[a] ?? []).some((w) => query.includes(w))) score += 0.03;
  if (CHEAP_WORDS.some((w) => query.includes(w))) score += d.budget === "低" ? 0.08 : d.budget === "中" ? 0.04 : 0;
  if (LUXURY_WORDS.some((w) => query.includes(w))) score += d.budget === "高" || d.budget === "中高" ? 0.05 : 0;
  return Math.min(score, 0.3);
}

export type RetrieveMode = "vector" | "keyword";
export interface RetrieveResult {
  docs: RetrievedDoc[];
  /** vector＝Embedding 向量搜尋；keyword＝Embedding 或向量搜尋失敗時改用的關鍵字搜尋（BM25） */
  mode: RetrieveMode;
}

/**
 * 檢索相關景點：先用 Gemini Embedding ＋ Firestore 向量搜尋；
 * Embedding API 或向量搜尋失敗時，自動改用關鍵字搜尋，AI 助理照常回答（不會載入本機模型）。
 */
export async function retrieve(query: string, topK = config.ragTopK): Promise<RetrieveResult> {
  const start = Date.now();
  try {
    const docs = await vectorRetrieve(query, topK);
    return { docs, mode: "vector" };
  } catch (err) {
    log.warn({ err: (err as Error).message, query }, "Vector retrieve failed, falling back to keyword search");
    const docs = await keywordRetrieve(query, topK);
    log.info({ query, ms: Date.now() - start, hits: docs.map((d) => d.name) }, "Keyword retrieve");
    return { docs, mode: "keyword" };
  }
}

async function vectorRetrieve(query: string, topK: number): Promise<RetrievedDoc[]> {
  const start = Date.now();
  const queryVector = await embed(query, "query");
  const scope = scopeCountries(query);

  // 多取一些候選，再依地區與關鍵字重新排序
  const snap = await destinations()
    .findNearest({
      vectorField: "embedding",
      queryVector,
      limit: Math.max(topK * 6, 24),
      distanceMeasure: "COSINE",
      distanceResultField: "distance",
    })
    .get();

  const toDoc = (doc: FirebaseFirestore.DocumentSnapshot, distance: number) => ({
    id: doc.id,
    ...DestinationSchema.parse(doc.data()),
    distance,
  });
  let candidates: RetrievedDoc[] = snap.docs.map((doc) => toDoc(doc, Number(doc.data().distance ?? 1)));

  if (scope) {
    const inScope = candidates.filter((d) => scope.includes(d.country));
    // 範圍內候選不足時，直接依國家補上（Firestore "in" 最多 30 個值）
    if (inScope.length < topK) {
      const have = new Set(inScope.map((d) => d.id));
      const extra = await destinations().where("country", "in", scope.slice(0, 30)).select(...PUBLIC_FIELDS).get();
      for (const doc of extra.docs) if (!have.has(doc.id)) inScope.push(toDoc(doc, 1));
    }
    candidates = inScope;
  }

  const ranked = candidates
    .map((d) => ({ d, score: 1 - d.distance + keywordBoost(query, d) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  log.info(
    {
      query,
      scope,
      ms: Date.now() - start,
      hits: ranked.map((x) => ({ id: x.d.id, name: x.d.name, distance: x.d.distance.toFixed(3), score: x.score.toFixed(3) })),
    },
    "RAG retrieve",
  );
  return ranked.map((x) => x.d);
}

/** 關鍵字索引快取 5 分鐘（景點資料不常變；後台修改後最慢 5 分鐘反映在備援搜尋） */
let bm25: { at: number; index: Bm25Index<PublicDestination> } | null = null;
async function keywordIndex(): Promise<Bm25Index<PublicDestination>> {
  if (bm25 && Date.now() - bm25.at < 5 * 60_000) return bm25.index;
  const list = await listDestinations();
  bm25 = { at: Date.now(), index: buildBm25(list, (d) => toDocumentText(d)) };
  return bm25.index;
}

/** 關鍵字檢索：BM25 分數正規化到 0–1，再加上同樣的地區範圍與關鍵字加權 */
export async function keywordRetrieve(query: string, topK = config.ragTopK): Promise<RetrievedDoc[]> {
  const index = await keywordIndex();
  const scope = scopeCountries(query);
  const scored = index.score(query).filter((x) => !scope || scope.includes(x.item.country));
  const max = Math.max(...scored.map((x) => x.score), 0) || 1;
  return scored
    .map((x) => ({ d: x.item, score: x.score / max + keywordBoost(query, x.item) }))
    .filter((x) => x.score > 0 || scope)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((x) => ({ ...x.d, distance: 1 - Math.min(x.score, 1) }));
}

export type PublicDestination = Destination & { id: string };

/** 列出所有景點（不含向量） */
export async function listDestinations(): Promise<PublicDestination[]> {
  const snap = await destinations().select(...PUBLIC_FIELDS).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...DestinationSchema.parse(doc.data()) }));
}

/** 取得單一景點；找不到時回傳 null */
export async function getDestination(id: string): Promise<PublicDestination | null> {
  const doc = await destinations().doc(id).get();
  if (!doc.exists) return null;
  return { id: doc.id, ...DestinationSchema.parse(doc.data()) };
}
