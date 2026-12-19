import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { embed } from "./embeddings.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";
import { AUDIENCES, CATEGORIES, labelOf } from "../shared/taxonomy.js";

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
});
export type Destination = z.infer<typeof DestinationSchema>;

/** 前端 / API 不需要的內部欄位 */
const PUBLIC_FIELDS = Object.keys(DestinationSchema.shape);

export interface RetrievedDoc extends Destination {
  id: string;
  distance: number;
}

/** 把一筆景點資料組成要拿去做 embedding / 給 LLM 看的文字 */
export function toDocumentText(d: Destination): string {
  return [
    `景點：${d.name}（${d.country}・${d.city}）`,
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
export async function upsertDestination(input: Destination, id?: string): Promise<string> {
  const d = DestinationSchema.parse(input);
  const text = toDocumentText(d);
  const vector = await embed(text);
  const ref = id ? destinations().doc(id) : destinations().doc();
  await ref.set(
    {
      ...d,
      text,
      embedding: FieldValue.vector(vector),
      schemaVersion: 2,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  log.info({ id: ref.id, name: d.name }, "Destination upserted");
  return ref.id;
}

/** RAG 檢索：用 Firestore 向量搜尋找出最相近的景點 */
export async function retrieve(query: string, topK = config.ragTopK): Promise<RetrievedDoc[]> {
  const start = Date.now();
  const queryVector = await embed(query);

  const snap = await destinations()
    .findNearest({
      vectorField: "embedding",
      queryVector,
      limit: topK,
      distanceMeasure: "COSINE",
      distanceResultField: "distance",
    })
    .get();

  const docs = snap.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...DestinationSchema.parse(data),
      distance: Number(data.distance ?? 0),
    };
  });

  log.info(
    {
      query,
      ms: Date.now() - start,
      hits: docs.map((d) => ({ id: d.id, name: d.name, distance: d.distance.toFixed(3) })),
    },
    "RAG retrieve",
  );
  return docs;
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
