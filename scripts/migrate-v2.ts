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
import { mkdir, writeFile } from "node:fs/promises";
import { COLLECTIONS } from "../src/config.js";
import { db } from "../src/firebase.js";
import { logger } from "../src/logger.js";
import { upsertDestination } from "../src/rag.js";
import { loadSeedData } from "../src/seedData.js";

const dryRun = process.argv.includes("--dry-run");
const col = db.collection(COLLECTIONS.destinations);

// 1) 備份
const snap = await col.get();
const backup = snap.docs.map((d) => {
  const data = d.data();
  const plain: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "toArray" in v && typeof v.toArray === "function") plain[k] = { __vector: v.toArray() };
    else if (v && typeof v === "object" && "toDate" in v && typeof v.toDate === "function") plain[k] = { __timestamp: v.toDate().toISOString() };
    else plain[k] = v;
  }
  return { id: d.id, data: plain };
});
await mkdir("backups", { recursive: true });
const file = `backups/destinations-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
await writeFile(file, JSON.stringify(backup));
logger.info({ file, count: backup.length }, "Backup written");

// 2) 更新：只處理 seed 資料中存在的 id，其他使用者新增的景點不受影響
const items = await loadSeedData();
const existing = new Set(snap.docs.map((d) => d.id));
for (const { id, ...dest } of items) {
  const action = existing.has(id) ? "update" : "create";
  if (dryRun) {
    logger.info({ id, action }, "[dry-run] would upsert");
    continue;
  }
  await upsertDestination(dest, id);
}
logger.info({ dryRun }, "Migration v2 complete ✅  還原方式：npm run migrate:rollback -- " + file);
setTimeout(() => process.exit(0), 500);
