/**
 * Migration v3：讓 Firestore 成為景點資料的唯一來源。
 * 把原本只存在 JSON 檔裡的查詢關鍵字（geoQuery、wikiTitle、wikiTitleEn）寫進每個景點的 lookup 欄位，
 * 之後 npm run enrich 直接讀寫 Firestore，JSON 檔改由 npm run export 從資料庫匯出當備份。
 *
 * 安全性：先備份；只用 merge 寫入 lookup 與 schemaVersion，不改動其他欄位，也不重新產生向量。
 * 用法：npm run migrate:v3   （加 --dry-run 只預覽；可指定來源檔：npm run migrate:v3 -- 檔案.json）
 */
import { FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS } from "../backend/config.js";
import { db } from "../backend/firebase.js";
import { logger } from "../backend/logger.js";
import { loadSeedData } from "../backend/seedData.js";
import { backupDestinations } from "./lib/backup.js";

const dryRun = process.argv.includes("--dry-run");
const file = process.argv.slice(2).find((a) => a.endsWith(".json"));
const { file: backupFile, ids } = await backupDestinations();
const col = db.collection(COLLECTIONS.destinations);
let updated = 0;
for (const { id, lookup } of await loadSeedData(file)) {
  if (!lookup.geoQuery && !lookup.wikiTitle && !lookup.wikiTitleEn) {
    logger.warn({ id }, "No lookup keywords in source file, skipped");
    continue;
  }
  if (!ids.has(id)) {
    logger.warn({ id }, "Not in Firestore yet, skipped (run npm run seed first)");
    continue;
  }
  if (dryRun) {
    logger.info({ id, lookup }, "[dry-run] would set lookup");
    continue;
  }
  await col.doc(id).set({ lookup, schemaVersion: 3, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  updated++;
}
logger.info({ updated, dryRun }, "Migration v3 complete ✅  還原方式：npm run migrate:rollback -- " + backupFile);
setTimeout(() => process.exit(0), 500);
