import { mkdir, writeFile } from "node:fs/promises";
import { COLLECTIONS } from "../../backend/config.js";
import { db } from "../../backend/firebase.js";
import { logger } from "../../backend/logger.js";

/** 把 destinations 全部文件（含向量、時間）備份到 backups/，回傳檔名與現有文件 id */
export async function backupDestinations() {
  const snap = await db.collection(COLLECTIONS.destinations).get();
  const backup = snap.docs.map((d) => {
    const plain: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d.data())) {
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
  return { file, ids: new Set(snap.docs.map((d) => d.id)) };
}
