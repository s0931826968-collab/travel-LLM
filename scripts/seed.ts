/**
 * 把景點 JSON 檔匯入 Firestore（建立新的資料庫，或從 npm run export 的備份還原）。
 * 會重新產生 embedding；同 id 以 merge 更新，不會刪除資料庫中的其他景點。
 * 用法：npm run seed                       （預設 data/destinations.json）
 *       npm run seed -- 其他檔案.json
 */
import { logger } from "../backend/logger.js";
import { upsertDestination } from "../backend/rag.js";
import { DATA_FILE, loadSeedData } from "../backend/seedData.js";

const file = process.argv[2] ?? DATA_FILE;
const items = await loadSeedData(file);
logger.info({ file, count: items.length }, "Importing destinations into Firestore...");
for (const { id, dest, lookup } of items) await upsertDestination(dest, id, lookup);
logger.info("Import complete ✅");
setTimeout(() => process.exit(0), 500);
