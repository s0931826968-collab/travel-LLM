/**
 * 把 Firestore 的景點資料匯出成 JSON（備份、版本控制、搬到新專案時用 npm run seed 匯入）。
 * 不含向量與時間欄位（匯入時會重新產生）。
 * 用法：npm run export                 （預設寫到 data/destinations.json）
 *       npm run export -- 其他路徑.json
 */
import { writeFile } from "node:fs/promises";
import { COLLECTIONS } from "../backend/config.js";
import { db } from "../backend/firebase.js";
import { logger } from "../backend/logger.js";
import { DestinationSchema, LookupSchema } from "../backend/rag.js";
import { DATA_FILE } from "../backend/seedData.js";
import { REGIONS, regionOf } from "../shared/taxonomy.js";

const file = process.argv[2] ?? DATA_FILE;
const snap = await db.collection(COLLECTIONS.destinations).select(...Object.keys(DestinationSchema.shape), "lookup").get();
const order = (country: string) => {
  const i = REGIONS.findIndex((r) => r.id === regionOf(country));
  return i < 0 ? 99 : i;
};
const items = snap.docs
  .map((d) => {
    const { lookup, ...data } = d.data();
    return { id: d.id, ...DestinationSchema.parse(data), lookup: LookupSchema.parse(lookup ?? {}) };
  })
  .sort((a, b) => order(a.country) - order(b.country) || a.country.localeCompare(b.country, "zh-Hant") || a.id.localeCompare(b.id));
await writeFile(file, JSON.stringify(items, null, 2) + "\n");
logger.info({ file, count: items.length }, "Export complete ✅");
setTimeout(() => process.exit(0), 500);
