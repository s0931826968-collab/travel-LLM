/**
 * 從 migrate-v2 產生的備份檔還原 destinations。
 * 用法：npm run migrate:rollback -- backups/destinations-XXXX.json
 * 備份中存在的文件會被完整還原成備份時的內容；備份後才新增的文件不會被刪除。
 */
import { readFile } from "node:fs/promises";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { COLLECTIONS } from "../backend/config.js";
import { db } from "../backend/firebase.js";
import { logger } from "../backend/logger.js";

const file = process.argv[2];
if (!file) {
  console.error("請指定備份檔：npm run migrate:rollback -- backups/destinations-XXXX.json");
  process.exit(1);
}
const backup: { id: string; data: Record<string, any> }[] = JSON.parse(await readFile(file, "utf-8"));
const col = db.collection(COLLECTIONS.destinations);
for (const { id, data } of backup) {
  const restored: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "__vector" in v) restored[k] = FieldValue.vector(v.__vector);
    else if (v && typeof v === "object" && "__timestamp" in v) restored[k] = Timestamp.fromDate(new Date(v.__timestamp));
    else restored[k] = v;
  }
  await col.doc(id).set(restored); // 不用 merge：完整還原成備份內容
  logger.info({ id }, "Restored");
}
logger.info({ count: backup.length }, "Rollback complete ✅");
setTimeout(() => process.exit(0), 500);
