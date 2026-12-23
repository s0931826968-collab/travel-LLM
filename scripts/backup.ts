/**
 * 完整備份到 backups/full-時間.jsonl.gz（設定 BACKUP_PASSPHRASE 時加密，檔名加 .enc）。唯讀，不會修改資料庫。
 * 用法：npm run backup
 * 寫完會重新讀取驗證，並刪除超過 BACKUP_KEEP_DAYS（預設 30）天的 full-* 備份；至少保留最新 3 份。
 */
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { config } from "../backend/config.js";
import { createBackup, pack, sha256, unpack } from "./lib/fullBackup.js";

const DIR = "backups";
const passphrase = process.env.BACKUP_PASSPHRASE || undefined;
const keepDays = Number(process.env.BACKUP_KEEP_DAYS || 30);

const backup = await createBackup(config.firebaseProjectId ?? null);
if (!backup.meta.docs) throw new Error("資料庫是空的，沒有建立備份（請確認 FIREBASE_PROJECT_ID 與金鑰）");
await mkdir(DIR, { recursive: true });
const file = `${DIR}/full-${backup.meta.createdAt.replace(/[:.]/g, "-")}.jsonl.gz${passphrase ? ".enc" : ""}`;
const bytes = pack(backup, passphrase);
await writeFile(file, bytes, { mode: 0o600 });
const check = unpack(await readFile(file), passphrase);
console.log(`✅ ${file}（${(bytes.length / 1024).toFixed(0)} KB，sha256 ${sha256(bytes).slice(0, 16)}…）`);
console.log(`   已重新讀取驗證：${check.meta.docs} 筆文件、${check.meta.authUsers} 個登入帳號`, check.meta.collections);
if (!passphrase) console.log("⚠️ 備份沒有加密，內含會員個人資料。設定 BACKUP_PASSPHRASE 可以加密；不要上傳到公開的地方。");

const all = (await readdir(DIR)).filter((f) => /^full-.*\.jsonl\.gz(\.enc)?$/.test(f)).sort().reverse();
for (const f of all.slice(3)) {
  if (Date.now() - (await stat(`${DIR}/${f}`)).mtimeMs > keepDays * 86_400_000) {
    await unlink(`${DIR}/${f}`);
    console.log(`   已刪除過期備份 ${f}`);
  }
}
setTimeout(() => process.exit(0), 300);
