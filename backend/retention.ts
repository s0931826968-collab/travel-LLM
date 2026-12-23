/** 資料保留期限：每天刪除已過期的使用次數、稽核紀錄與分享連結（只刪有 expireAt 且已到期的文件） */
import { COLLECTIONS } from "./config.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";

const log = childLogger("retention");

export async function purgeExpired(now = new Date()): Promise<number> {
  let deleted = 0;
  for (const name of [COLLECTIONS.usage, COLLECTIONS.auditLogs, COLLECTIONS.shares]) {
    for (;;) {
      const snap = await db.collection(name).where("expireAt", "<", now).limit(300).get();
      if (snap.empty) break;
      const batch = db.batch();
      for (const d of snap.docs) batch.delete(d.ref);
      await batch.commit();
      deleted += snap.size;
    }
  }
  if (deleted) log.info({ deleted }, "Expired records deleted");
  return deleted;
}

export function startRetention() {
  const run = () => purgeExpired().catch((err) => log.warn({ err: (err as Error).message }, "Retention purge failed"));
  setTimeout(run, 60_000).unref();
  setInterval(run, 24 * 3600_000).unref();
}
