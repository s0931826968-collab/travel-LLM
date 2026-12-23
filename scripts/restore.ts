/**
 * 從 npm run backup 的檔案還原。預設只預覽，不寫入。
 *   npm run restore -- backups/full-XXXX.jsonl.gz                       預覽
 *   npm run restore -- 檔案 --only destinations,settings                只看／只還原部分集合
 *   npm run restore -- 檔案 --apply --project 專案ID                    實際寫入（要輸入專案 ID 確認）
 *   加 --auth 一併還原缺少的登入帳號
 * 會整份覆寫同路徑的文件，備份之後才新增的文件不會刪除。還原正式環境前，請先再跑一次 npm run backup。
 */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { config } from "../backend/config.js";
import { applyRestore, planRestore, restoreAuthUsers, unpack } from "./lib/fullBackup.js";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { apply: { type: "boolean" }, auth: { type: "boolean" }, only: { type: "string" }, project: { type: "string" } } });
const file = positionals[0];
if (!file) {
  console.error("請指定備份檔：npm run restore -- backups/full-XXXX.jsonl.gz");
  process.exit(1);
}
const backup = unpack(await readFile(file), process.env.BACKUP_PASSPHRASE || undefined);
const only = values.only?.split(",").map((s) => s.trim()).filter(Boolean);
const unknown = only?.filter((c) => !(c in backup.meta.collections));
if (unknown?.length) throw new Error(`備份裡沒有這些集合：${unknown.join("、")}`);
const target = config.firebaseProjectId ?? "";
console.log(`備份：${backup.meta.createdAt}（專案 ${backup.meta.projectId}）`, backup.meta.collections);
console.log(`目標：專案 ${target}${process.env.FIRESTORE_EMULATOR_HOST ? "（模擬器）" : ""}`);
const plan = await planRestore(backup, only);
console.log(`將新增 ${plan.create} 筆、覆寫 ${plan.overwrite} 筆${values.auth ? `，並補回缺少的登入帳號（備份中共 ${backup.meta.authUsers} 個）` : ""}`);

if (!values.apply) {
  console.log("以上是預覽，沒有寫入。要實際還原請加上 --apply --project 專案ID");
} else if (values.project !== target) {
  console.error(`為了避免還原到錯誤的專案，請加上 --project ${target}`);
  process.exit(1);
} else {
  if (values.auth) console.log(`✅ 補回 ${await restoreAuthUsers(backup.authUsers)} 個登入帳號`);
  await applyRestore(plan.docs);
  console.log(`✅ 還原完成：${plan.docs.length} 筆`);
}
setTimeout(() => process.exit(0), 300);
