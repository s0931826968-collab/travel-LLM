/**
 * Migration：景點向量改用 Gemini Embedding（gemini-embedding-001，384 維）。
 * 伺服器不再載入本機模型（原本約多佔 500 MB 記憶體，Render 免費方案會被強制重啟）。
 *
 * 安全性：
 *  - 先完整備份 destinations（可用 npm run migrate:rollback -- 備份檔 還原），另外備份回收桶的向量
 *  - 舊向量保留在每筆文件的 embeddingLegacy 欄位（npm run migrate:embeddings:rollback 可換回）
 *  - 只更新 embedding 相關欄位，不改動景點內容與更新時間；已轉換過的會略過（可重複執行）
 *  - 維度相同（384），Firestore 向量索引不用重建
 * 用法：npm run migrate:embeddings   （加 --dry-run 只預覽，--force 全部重新產生）
 */
import { mkdir, writeFile } from "node:fs/promises";
import { FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS, config } from "../backend/config.js";
import { embedMany, embed } from "../backend/embeddings.js";
import { db } from "../backend/firebase.js";
import { logger } from "../backend/logger.js";
import { DestinationSchema, toDocumentText } from "../backend/rag.js";
import { backupDestinations } from "./lib/backup.js";

const LEGACY_MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const dryRun = process.argv.includes("--dry-run");
const force = process.argv.includes("--force");
const BATCH = 20;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toArray = (v: any): number[] | null => (v && typeof v.toArray === "function" ? v.toArray() : null);

const { file: backupFile } = await backupDestinations();
const trashSnap = await db.collection(COLLECTIONS.destinationsTrash).get();
await mkdir("backups", { recursive: true });
const trashFile = `backups/trash-embeddings-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
await writeFile(trashFile, JSON.stringify(trashSnap.docs.map((d) => ({ id: d.id, embedding: toArray(d.data().embedding), embeddingModel: d.data().embeddingModel ?? null }))));
logger.info({ trashFile, count: trashSnap.size }, "Trash embeddings backed up");

let converted = 0;
let skipped = 0;
for (const name of [COLLECTIONS.destinations, COLLECTIONS.destinationsTrash]) {
  const snap = await db.collection(name).get();
  const todo = snap.docs.filter((d) => force || d.data().embeddingModel !== config.embeddingModel);
  skipped += snap.size - todo.length;
  logger.info({ collection: name, total: snap.size, todo: todo.length }, "Embedding migration");
  for (let i = 0; i < todo.length; i += BATCH) {
    const chunk = todo.slice(i, i + BATCH);
    const texts = chunk.map((d) => {
      const data = d.data();
      return typeof data.text === "string" && data.text ? data.text : toDocumentText(DestinationSchema.parse(data));
    });
    if (dryRun) {
      chunk.forEach((d) => logger.info({ collection: name, id: d.id }, "[dry-run] would re-embed"));
      continue;
    }
    const vectors = await embedMany(texts, "document");
    const batch = db.batch();
    chunk.forEach((d, j) => {
      const data = d.data();
      const old = toArray(data.embedding);
      const patch: Record<string, unknown> = { embedding: FieldValue.vector(vectors[j]), embeddingModel: config.embeddingModel };
      // 第一次轉換時保留舊向量（之後重跑不覆蓋）
      if (old && !data.embeddingLegacy && data.embeddingModel !== config.embeddingModel) {
        patch.embeddingLegacy = FieldValue.vector(old);
        patch.embeddingLegacyModel = data.embeddingModel ?? LEGACY_MODEL;
      }
      batch.set(d.ref, patch, { merge: true });
    });
    await batch.commit();
    converted += chunk.length;
    logger.info({ collection: name, done: Math.min(i + BATCH, todo.length), of: todo.length }, "Re-embedded");
    await sleep(1500); // 免費額度有每分鐘上限
  }
}

// 驗證：用新的向量搜尋一次
if (!dryRun) {
  const snap = await db
    .collection(COLLECTIONS.destinations)
    .findNearest({ vectorField: "embedding", queryVector: await embed("適合賞楓的寺廟", "query"), limit: 3, distanceMeasure: "COSINE", distanceResultField: "distance" })
    .get();
  logger.info({ sample: snap.docs.map((d) => `${d.data().name}（${Number(d.data().distance).toFixed(3)}）`) }, "Vector search check: 適合賞楓的寺廟");
}
logger.info(
  { converted, skipped, dryRun },
  `Embedding migration complete ✅  完整還原：npm run migrate:rollback -- ${backupFile}；只換回舊向量：npm run migrate:embeddings:rollback`,
);
setTimeout(() => process.exit(0), 500);
