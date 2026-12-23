/**
 * 清除舊版的問答紀錄（最上層 chats 集合）。舊版會保存所有人的提問與回答，而且沒有記錄屬於誰，
 * 使用者無法查看或刪除；新版已不再寫入。預設只統計，加 --apply 才會永久刪除。
 * 用法：npm run purge:chats            只統計
 *       npm run purge:chats -- --apply  永久刪除（無法復原）
 */
import { COLLECTIONS } from "../backend/config.js";
import { db } from "../backend/firebase.js";

const col = db.collection(COLLECTIONS.chats);
const refs = await col.listDocuments();
let messages = 0;
for (const r of refs) messages += (await r.collection("messages").count().get()).data().count;
console.log(`舊問答紀錄：${refs.length} 個對話、${messages} 則問答`);
if (!process.argv.includes("--apply")) console.log("這是預覽，沒有刪除。確定要永久刪除請加上 -- --apply");
else {
  await db.recursiveDelete(col);
  console.log("✅ 已永久刪除");
}
setTimeout(() => process.exit(0), 300);
