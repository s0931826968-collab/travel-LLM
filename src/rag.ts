import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { embed } from "./embeddings.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";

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
});
export type Destination = z.infer<typeof DestinationSchema>;

export interface RetrievedDoc extends Destination {
  id: string;
  distance: number;
}

/** 把一筆景點資料組成要拿去做 embedding / 給 LLM 看的文字 */
export function toDocumentText(d: Destination): string {
  return [
    `景點：${d.name}（${d.country}・${d.city}）`,
    d.tags.length ? `標籤：${d.tags.join("、")}` : "",
    d.bestSeason ? `最佳季節：${d.bestSeason}` : "",
    d.budget ? `預算：${d.budget}` : "",
    `介紹：${d.description}`,
    d.tips.length ? `小提醒：${d.tips.join("；")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const destinations = () => db.collection(COLLECTIONS.destinations);

/** 新增（或用 id 覆寫）一筆景點，並寫入向量欄位 */
export async function upsertDestination(input: Destination, id?: string): Promise<string> {
  const d = DestinationSchema.parse(input);
  const text = toDocumentText(d);
  const vector = await embed(text);
  const ref = id ? destinations().doc(id) : destinations().doc();
  await ref.set({
    ...d,
    text,
    embedding: FieldValue.vector(vector),
    updatedAt: FieldValue.serverTimestamp(),
  });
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

/** 列出所有景點（給前端卡片用，不含向量） */
export async function listDestinations(): Promise<(Destination & { id: string })[]> {
  const snap = await destinations().select(...Object.keys(DestinationSchema.shape)).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...DestinationSchema.parse(doc.data()) }));
}
