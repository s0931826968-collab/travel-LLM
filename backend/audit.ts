/** 管理操作稽核紀錄：auditLogs 集合（只由伺服器寫入，後台沒有修改或刪除的功能），保留 AUDIT_RETENTION_DAYS 天 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { retentionDate } from "./access.js";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";

const log = childLogger("audit");

export async function audit(by: string, action: string, detail: Record<string, unknown> = {}) {
  log.info({ action, by, detail: JSON.stringify(detail) }, "Admin action");
  try {
    await db.collection(COLLECTIONS.auditLogs).add({ action, by, detail: JSON.parse(JSON.stringify(detail)), at: FieldValue.serverTimestamp(), expireAt: retentionDate(config.auditRetentionDays) });
  } catch (err) {
    log.error({ err, action, by }, "Audit write failed"); // 操作已完成，不因為紀錄失敗而回報錯誤
  }
}

export async function recentAudit(limit: number) {
  const snap = await db.collection(COLLECTIONS.auditLogs).orderBy("at", "desc").limit(limit).get();
  return snap.docs.map((d) => {
    const { action, by, detail, at } = d.data();
    return { id: d.id, action, by, detail, at: at instanceof Timestamp ? at.toMillis() : null };
  });
}
