/**
 * Migration v2：為景點加上月份、天數、族群、主題、美食、座標、照片等欄位。
 *
 * 安全性：
 *  1. 執行前先把 destinations 全部文件（含向量）備份到 backups/ 資料夾
 *  2. 只用 merge 更新，不刪除任何既有欄位或文件
 *  3. 可用 npm run migrate:rollback -- backups/<檔名>.json 還原
 *
 * 用法：npm run migrate        （加 --dry-run 只顯示會更新哪些文件）
 */
import { logger } from "../backend/logger.js";
import { upsertDestination } from "../backend/rag.js";
import { loadSeedData } from "../backend/seedData.js";
import { backupDestinations } from "./lib/backup.js";

const dryRun = process.argv.includes("--dry-run");
const { file, ids: existing } = await backupDestinations();

// 只處理資料檔中存在的 id，其他使用者新增的景點不受影響
for (const { id, dest, lookup } of await loadSeedData()) {
  const action = existing.has(id) ? "update" : "create";
  if (dryRun) {
    logger.info({ id, action }, "[dry-run] would upsert");
    continue;
  }
  await upsertDestination(dest, id, lookup);
}
logger.info({ dryRun }, "Migration complete ✅  還原方式：npm run migrate:rollback -- " + file);
setTimeout(() => process.exit(0), 500);
