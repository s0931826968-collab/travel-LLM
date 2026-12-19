/**
 * 把 data/destinations.json 的景點資料做 embedding 後寫入 Firestore。
 * 用法：npm run seed
 */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { logger } from "../src/logger.js";
import { DestinationSchema, upsertDestination } from "../src/rag.js";

const Seed = z.array(DestinationSchema.extend({ id: z.string() }));

const raw = JSON.parse(await readFile("data/destinations.json", "utf-8"));
const items = Seed.parse(raw);

logger.info({ count: items.length }, "Seeding destinations...");
for (const { id, ...dest } of items) {
  await upsertDestination(dest, id);
}
logger.info("Seed complete ✅");
// 等 log transport 寫完再結束
setTimeout(() => process.exit(0), 500);
