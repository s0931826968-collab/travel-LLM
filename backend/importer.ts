/**
 * 後台「一鍵匯入」：依國家從開放資料找出資料庫裡還沒有的熱門景點，產生草稿給管理員確認。
 *  - 景點清單：Wikidata（CC0），依「景點類型＋所在國家＋有座標＋有中文維基條目」篩選，
 *    以 Wikidata 連結的語言版本數排序（只用來挑選，不會當成評分或人氣顯示）
 *  - 介紹：中文維基百科條目導言（CC BY-SA 4.0，介紹末尾註明出處）
 *  - 座標：Wikidata 的座標（P625）；城市：OpenStreetMap Nominatim 反查
 *  - 照片：維基百科條目代表圖（Wikimedia Commons，記錄作者與授權）
 * 透過官方 API 取得，不抓取網頁 HTML；最佳季節、預算、美食、小提醒等沒有可靠來源的欄位一律留空。
 * 這裡只產生草稿，實際寫入仍走 POST /api/admin/destinations（同樣的驗證與 embedding）。
 */
import { COLLECTIONS } from "./config.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";
import { getJson, reverseCity, wikiImages, type SourcedImage } from "./sources.js";

const log = childLogger("importer");

/** 可匯入的國家：Wikidata 項目與景點代碼前綴（與既有資料一致，例如 tw-alishan） */
export const IMPORT_COUNTRIES: Record<string, { qid: string; code: string }> = {
  台灣: { qid: "Q865", code: "tw" },
  日本: { qid: "Q17", code: "jp" },
  韓國: { qid: "Q884", code: "kr" },
  中國: { qid: "Q148", code: "cn" },
  泰國: { qid: "Q869", code: "th" },
  越南: { qid: "Q881", code: "vn" },
  新加坡: { qid: "Q334", code: "sg" },
  馬來西亞: { qid: "Q833", code: "my" },
  法國: { qid: "Q142", code: "fr" },
  英國: { qid: "Q145", code: "gb" },
  德國: { qid: "Q183", code: "de" },
  瑞士: { qid: "Q39", code: "ch" },
  義大利: { qid: "Q38", code: "it" },
  西班牙: { qid: "Q29", code: "es" },
  葡萄牙: { qid: "Q45", code: "pt" },
  芬蘭: { qid: "Q33", code: "fi" },
  挪威: { qid: "Q20", code: "no" },
  美國: { qid: "Q30", code: "us" },
  加拿大: { qid: "Q16", code: "ca" },
  墨西哥: { qid: "Q96", code: "mx" },
};

/** 景點類型（Wikidata P31）→ 標籤與旅遊主題。主題只依類型本身推得（博物館＝歷史文化），不做額外推測 */
const TYPES: { qid: string; tag: string; categories: string[] }[] = [
  { qid: "Q570116", tag: "觀光景點", categories: [] },
  { qid: "Q46169", tag: "國家公園", categories: ["nature", "adventure"] },
  { qid: "Q33506", tag: "博物館", categories: ["culture"] },
  { qid: "Q207694", tag: "美術館", categories: ["culture"] },
  { qid: "Q44539", tag: "寺廟", categories: ["culture"] },
  { qid: "Q5393308", tag: "佛寺", categories: ["culture"] },
  { qid: "Q845945", tag: "神社", categories: ["culture"] },
  { qid: "Q16970", tag: "教堂", categories: ["culture"] },
  { qid: "Q2977", tag: "主教座堂", categories: ["culture"] },
  { qid: "Q23413", tag: "城堡", categories: ["culture"] },
  { qid: "Q16560", tag: "宮殿", categories: ["culture"] },
  { qid: "Q57821", tag: "防禦工事", categories: ["culture"] },
  { qid: "Q1785071", tag: "古堡", categories: ["culture"] },
  { qid: "Q839954", tag: "遺跡", categories: ["culture"] },
  { qid: "Q5003624", tag: "紀念地", categories: ["culture"] },
  { qid: "Q4989906", tag: "紀念建築", categories: ["culture"] },
  { qid: "Q676050", tag: "舊城區", categories: ["culture", "city"] },
  { qid: "Q15243209", tag: "歷史街區", categories: ["culture", "city"] },
  { qid: "Q8502", tag: "山岳", categories: ["nature", "adventure"] },
  { qid: "Q23397", tag: "湖泊", categories: ["nature"] },
  { qid: "Q34038", tag: "瀑布", categories: ["nature"] },
  { qid: "Q150784", tag: "峽谷", categories: ["nature", "adventure"] },
  { qid: "Q35509", tag: "洞穴", categories: ["nature", "adventure"] },
  { qid: "Q40080", tag: "海灘", categories: ["island"] },
  { qid: "Q177380", tag: "溫泉", categories: ["onsen"] },
  { qid: "Q22698", tag: "公園", categories: ["nature"] },
  { qid: "Q1107656", tag: "庭園", categories: ["nature"] },
  { qid: "Q167346", tag: "植物園", categories: ["nature"] },
  { qid: "Q43501", tag: "動物園", categories: ["family"] },
  { qid: "Q194195", tag: "遊樂園", categories: ["family"] },
  { qid: "Q2416723", tag: "主題樂園", categories: ["family"] },
  { qid: "Q11303", tag: "摩天大樓", categories: ["city"] },
  { qid: "Q12518", tag: "高塔", categories: ["city"] },
  { qid: "Q174782", tag: "廣場", categories: ["city"] },
];
const TYPE_BY_QID = new Map(TYPES.map((t) => [t.qid, t]));

interface Candidate {
  qid: string;
  title: string; // 中文維基條目標題
  sitelinks: number;
  lat: number;
  lng: number;
  types: string[];
}

export interface ImportDraft {
  id: string;
  qid: string;
  data: {
    name: string;
    country: string;
    city: string;
    description: string;
    bestSeason: string;
    budget: string;
    tags: string[];
    tips: string[];
    foods: string[];
    months: number[];
    categories: string[];
    audiences: string[];
    days: null;
    location: { lat: number; lng: number; displayName?: string; source: string; sourceUrl: string };
    image: SourcedImage | null;
  };
  lookup: { wikiTitle: string; wikidata: string };
  sources: { wikipedia: string; wikidata: string };
}

/* ---------------- Wikidata 候選清單 ---------------- */

const CACHE_MS = 6 * 60 * 60 * 1000;
const candidateCache = new Map<string, { at: number; list: Candidate[]; failed: number }>();

/** 一次查一種類型：查詢量小、不會逾時；optimizer 關閉讓查詢依撰寫順序執行（先類型再國家） */
function typeQuery(typeQid: string, countryQid: string) {
  return `SELECT ?item ?sl ?coord ?title WHERE {
  hint:Query hint:optimizer "None".
  ?item wdt:P31 wd:${typeQid}.
  ?item wdt:P17 wd:${countryQid}.
  ?item wikibase:sitelinks ?sl. FILTER(?sl >= 5)
  ?item wdt:P625 ?coord.
  ?zh schema:about ?item; schema:isPartOf <https://zh.wikipedia.org/>; schema:name ?title.
} ORDER BY DESC(?sl) LIMIT 40`;
}

const parsePoint = (wkt: string) => {
  const m = wkt.match(/Point\(([-\d.eE]+) ([-\d.eE]+)\)/);
  return m ? { lng: Number(m[1]), lat: Number(m[2]) } : null;
};

/** 依序執行，同時最多 limit 個（Wikidata Query Service 限制每個 IP 的同時查詢數） */
async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

async function candidatesFor(country: string): Promise<{ list: Candidate[]; failed: number }> {
  const hit = candidateCache.get(country);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  const { qid } = IMPORT_COUNTRIES[country];
  const byQid = new Map<string, Candidate>();
  let failed = 0;
  await pool(TYPES, 3, async (type) => {
    try {
      const j = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(typeQuery(type.qid, qid))}`, 2);
      for (const b of j.results?.bindings ?? []) {
        const id = String(b.item.value).split("/").pop()!;
        const existing = byQid.get(id);
        if (existing) {
          if (!existing.types.includes(type.qid)) existing.types.push(type.qid);
          continue;
        }
        const p = parsePoint(b.coord.value);
        if (!p) continue;
        byQid.set(id, { qid: id, title: b.title.value, sitelinks: Number(b.sl.value), lat: p.lat, lng: p.lng, types: [type.qid] });
      }
    } catch (err) {
      failed++;
      log.warn({ type: type.qid, country, err: (err as Error).message }, "wikidata type query failed");
    }
  });
  if (failed === TYPES.length) throw Object.assign(new Error("Wikidata 暫時無法連線，請稍後再試"), { status: 502 });
  const list = [...byQid.values()].sort((a, b) => b.sitelinks - a.sitelinks);
  const entry = { at: Date.now(), list, failed };
  // 部分類型查詢失敗時不快取，下次重新查
  if (!failed) candidateCache.set(country, entry);
  return entry;
}

/* ---------------- 重複判斷 ---------------- */

/** 名稱正規化：臺→台、去掉括號註記與空白，用來比對是否為同一個景點 */
export const normName = (s: string) =>
  s.replace(/[（(][^）)]*[）)]/g, "").replace(/臺/g, "台").replace(/[\s·・‧\-_]/g, "").toLowerCase();

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
};

interface Known {
  id: string;
  name: string;
  qid?: string;
  wikiTitle?: string;
  location?: { lat: number; lng: number } | null;
}

/** 名稱只差這些通稱時視為同一個景點（墾丁＝墾丁國家公園、九份＝九份老街），但「台北」不等於「台北101」 */
const GENERIC = ["國家森林遊樂區", "森林遊樂區", "國家風景區", "風景區", "國家公園", "遊樂區", "老街", "古城", "舊城區", "歷史街區", "公園"].map((x) => normName(x));
const sameName = (a: string, b: string) => {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.startsWith(short) && GENERIC.includes(long.slice(short.length));
};

/** 與既有景點相同：同一個 Wikidata 項目、名稱相同（或只差通稱），或座標相距 300 公尺內 */
export function duplicateOf(c: { qid: string; names: string[]; lat: number; lng: number }, known: Known[]): Known | undefined {
  const names = c.names.map(normName).filter((n) => n.length >= 2);
  return known.find((k) => {
    if (k.qid && k.qid === c.qid) return true;
    const kn = [k.name, k.wikiTitle].filter(Boolean).map((n) => normName(n!)).filter((n) => n.length >= 2);
    if (names.some((n) => kn.some((m) => sameName(n, m)))) return true;
    return Boolean(k.location && km(k.location, c) < 0.3);
  });
}

async function knownDestinations(): Promise<Known[]> {
  const fields = ["name", "lookup", "location"];
  const [a, b] = await Promise.all([
    db.collection(COLLECTIONS.destinations).select(...fields).get(),
    db.collection(COLLECTIONS.destinationsTrash).select(...fields).get(),
  ]);
  return [...a.docs, ...b.docs].map((d) => {
    const x = d.data();
    return { id: d.id, name: String(x.name ?? ""), qid: x.lookup?.wikidata, wikiTitle: x.lookup?.wikiTitle, location: x.location ?? null };
  });
}

/* ---------------- 維基百科內容 ---------------- */

interface Article {
  name: string; // 台灣正體的條目名稱（去掉消歧義括號）
  extract: string;
  url: string;
}

/** 一次最多 20 篇（TextExtracts 的上限）：導言前幾句與台灣正體標題 */
async function articles(titles: string[]): Promise<Map<string, Article>> {
  const out = new Map<string, Article>();
  for (let i = 0; i < titles.length; i += 20) {
    const chunk = titles.slice(i, i + 20);
    const j = await getJson(
      `https://zh.wikipedia.org/w/api.php?action=query&format=json&prop=extracts|info&exintro=1&explaintext=1&exsentences=4&exlimit=20&inprop=varianttitles|url&redirects=1&variant=zh-tw&titles=${encodeURIComponent(chunk.join("|"))}`,
    );
    const alias = new Map<string, string>();
    for (const n of [...(j.query?.normalized ?? []), ...(j.query?.redirects ?? [])]) alias.set(n.to, n.from);
    for (const p of Object.values<any>(j.query?.pages ?? {})) {
      if (!p.extract) continue;
      let original = p.title as string;
      while (alias.has(original)) original = alias.get(original)!;
      const display = String(p.varianttitles?.["zh-tw"] ?? p.title);
      out.set(original, {
        name: display.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim(),
        extract: String(p.extract).replace(/\s+/g, " ").trim(),
        url: p.fullurl ?? `https://zh.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
      });
    }
  }
  return out;
}

/** 介紹控制在 600 字內並在句號處截斷，末尾註明出處（CC BY-SA 4.0 要求署名） */
function descriptionOf(a: Article, title: string) {
  let text = a.extract;
  if (text.length > 600) {
    const cut = text.slice(0, 600);
    const end = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
    text = end > 100 ? cut.slice(0, end + 1) : `${cut}…`;
  }
  return `${text}（介紹摘自維基百科「${title}」條目，依 CC BY-SA 4.0 授權）`;
}

/** 英文名稱轉成代碼，例如 Taipei 101 → tw-taipei-101；轉不出來就用 Wikidata 編號 */
async function englishLabels(qids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!qids.length) return out;
  const j = await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en&ids=${qids.join("|")}`);
  for (const [id, e] of Object.entries<any>(j.entities ?? {})) if (e.labels?.en?.value) out.set(id, e.labels.en.value);
  return out;
}
const slug = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/* ---------------- 主流程 ---------------- */

export async function buildDrafts({ country, count, exclude = [] }: { country: string; count: number; exclude?: string[] }) {
  const { code } = IMPORT_COUNTRIES[country];
  const [{ list, failed }, known] = await Promise.all([candidatesFor(country), knownDestinations()]);
  const excluded = new Set(exclude);

  // 1. 先用條目標題排除重複，多挑幾個備用（有些條目可能沒有導言）
  const picked: Candidate[] = [];
  const perType = new Map<string, number>();
  let duplicates = 0;
  for (const c of list) {
    if (picked.length >= count + 6) break;
    if (excluded.has(c.qid)) continue;
    const pickedKnown: Known[] = picked.map((p) => ({ id: p.qid, name: p.title, location: p }));
    if (duplicateOf({ qid: c.qid, names: [c.title], lat: c.lat, lng: c.lng }, [...known, ...pickedKnown])) {
      if (duplicateOf({ qid: c.qid, names: [c.title], lat: c.lat, lng: c.lng }, known)) duplicates++;
      continue;
    }
    // 同一類型最多 3 個，避免全部都是山或摩天大樓
    const type = c.types[0];
    if ((perType.get(type) ?? 0) >= 3) continue;
    perType.set(type, (perType.get(type) ?? 0) + 1);
    picked.push(c);
  }

  // 2. 取維基百科導言與正體標題，再用正體名稱比對一次
  const texts = await articles(picked.map((c) => c.title));
  const chosen: { c: Candidate; a: Article }[] = [];
  for (const c of picked) {
    if (chosen.length >= count) break;
    const a = texts.get(c.title);
    if (!a) continue;
    const others: Known[] = chosen.map(({ c: o, a: oa }) => ({ id: o.qid, name: oa.name, location: o }));
    if (duplicateOf({ qid: c.qid, names: [a.name, c.title], lat: c.lat, lng: c.lng }, [...known, ...others])) {
      duplicates++;
      continue;
    }
    chosen.push({ c, a });
  }

  // 3. 照片、英文名稱（產生代碼）、城市
  const titles = chosen.map(({ c }) => c.title);
  const [images, labels] = await Promise.all([
    titles.length ? wikiImages(titles, "zh").catch((err) => (log.warn({ err: err.message }, "wiki images failed"), new Map<string, SourcedImage | null>())) : new Map<string, SourcedImage | null>(),
    englishLabels(chosen.map(({ c }) => c.qid)).catch(() => new Map<string, string>()),
  ]);
  const usedIds = new Set(known.map((k) => k.id));
  const drafts: ImportDraft[] = [];
  for (const { c, a } of chosen) {
    const place = await reverseCity(c.lat, c.lng).catch((err) => (log.warn({ err: err.message }, "reverse geocode failed"), null));
    let id = `${code}-${slug(labels.get(c.qid) ?? "")}`.slice(0, 60).replace(/-+$/, "");
    if (id.length <= code.length + 2 || usedIds.has(id)) id = `${code}-${c.qid.toLowerCase()}`;
    usedIds.add(id);
    const types = c.types.map((t) => TYPE_BY_QID.get(t)!).filter(Boolean);
    const wikidataUrl = `https://www.wikidata.org/wiki/${c.qid}`;
    drafts.push({
      id,
      qid: c.qid,
      data: {
        name: a.name.slice(0, 60),
        country,
        city: (place?.city ?? country).slice(0, 60),
        description: descriptionOf(a, a.name),
        bestSeason: "",
        budget: "",
        tags: [...new Set(types.map((t) => t.tag).filter((t) => t !== "觀光景點"))],
        tips: [],
        foods: [],
        months: [],
        categories: [...new Set(types.flatMap((t) => t.categories))],
        audiences: [],
        days: null,
        location: {
          lat: Number(c.lat.toFixed(5)),
          lng: Number(c.lng.toFixed(5)),
          ...(place?.displayName ? { displayName: place.displayName } : {}),
          source: "Wikidata",
          sourceUrl: wikidataUrl,
        },
        image: images.get(c.title) ?? null,
      },
      lookup: { wikiTitle: c.title, wikidata: c.qid },
      sources: { wikipedia: a.url, wikidata: wikidataUrl },
    });
  }
  return { country, drafts, duplicates, partial: failed > 0, exhausted: drafts.length < count };
}
