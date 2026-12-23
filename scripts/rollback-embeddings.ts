/**
 * 把景點向量換回遷移前的舊向量（embeddingLegacy），並移除遷移時加上的欄位。
 * 注意：換回後必須搭配舊版程式（本機 embedding 模型），否則查詢向量與資料向量不相容，搜尋結果會失準
 * （這種情況下 AI 助理仍可運作，但只有在向量搜尋失敗時才會改用關鍵字搜尋）。
 * 用法：npm run migrate:embeddings:rollback
 */
import { FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS } from "../backend/config.js";
import { db } from "../backend/firebase.js";
import { logger } from "../backend/logger.js";

let restored = 0;
for (const name of [COLLECTIONS.destinations, COLLECTIONS.destinationsTrash]) {
  const snap = await db.collection(name).get();
  for (const d of snap.docs) {
    const legacy = d.data().embeddingLegacy;
    if (!legacy || typeof legacy.toArray !== "function") continue;
    await d.ref.update({
      embedding: FieldValue.vector(legacy.toArray()),
      embeddingModel: FieldValue.delete(),
      embeddingLegacy: FieldValue.delete(),
      embeddingLegacyModel: FieldValue.delete(),
    });
    restored++;
  }
}
logger.info({ restored }, "Embeddings rolled back ✅");
setTimeout(() => process.exit(0), 500);
