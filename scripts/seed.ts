/**
 * 把 data/destinations.json（＋ data/enrichment.json）做 embedding 後寫入 Firestore。
 * 用法：npm run seed
 */
import { logger } from "../src/logger.js";
import { upsertDestination } from "../src/rag.js";
import { loadSeedData } from "../src/seedData.js";

const items = await loadSeedData();
logger.info({ count: items.length }, "Seeding destinations...");
for (const { id, ...dest } of items) {
  await upsertDestination(dest, id);
}
logger.info("Seed complete ✅");
// 等 log transport 寫完再結束
setTimeout(() => process.exit(0), 500);
