/**
 * 完整備份與還原：Firestore 所有集合（含子集合與向量）＋ Firebase 登入帳號。
 * 格式：gzip 的 JSON Lines；設定 BACKUP_PASSPHRASE 時再用 AES-256-GCM 加密（檔名 .enc）。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { getAuth, type UserImportRecord } from "firebase-admin/auth";
import { DocumentReference, FieldValue, GeoPoint, Timestamp, type DocumentData } from "firebase-admin/firestore";
import { db } from "../../backend/firebase.js";

const MAGIC = Buffer.from("TRVBK1");
interface Line {
  path: string;
  data: unknown;
}
export interface Backup {
  meta: { version: 1; createdAt: string; projectId: string | null; collections: Record<string, number>; docs: number; authUsers: number };
  docs: Line[];
  authUsers: UserImportRecord[];
}

/* ---------- Firestore 型別 ↔ JSON ---------- */
export function encode(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Timestamp) return { $ts: [v.seconds, v.nanoseconds] };
  if (v instanceof GeoPoint) return { $geo: [v.latitude, v.longitude] };
  if (v instanceof DocumentReference) return { $ref: v.path };
  if (Buffer.isBuffer(v)) return { $bytes: v.toString("base64") };
  if ("toArray" in v && typeof v.toArray === "function") return { $vec: v.toArray() };
  if (Array.isArray(v)) return v.map(encode);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = encode(x);
  // 使用者資料剛好長得像上面的標記時，包一層避免還原時誤判
  return Object.keys(out).length === 1 && Object.keys(out)[0].startsWith("$") ? { $obj: out } : out;
}
export function decode(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(decode);
  const o = v as Record<string, any>;
  const keys = Object.keys(o);
  if (keys.length === 1) {
    if (keys[0] === "$ts") return new Timestamp(o.$ts[0], o.$ts[1]);
    if (keys[0] === "$geo") return new GeoPoint(o.$geo[0], o.$geo[1]);
    if (keys[0] === "$ref") return db.doc(o.$ref);
    if (keys[0] === "$bytes") return Buffer.from(o.$bytes, "base64");
    if (keys[0] === "$vec") return FieldValue.vector(o.$vec);
    if (keys[0] === "$obj") return Object.fromEntries(Object.entries(o.$obj).map(([k, x]) => [k, decode(x)]));
  }
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
}

/* ---------- 讀取 ---------- */
async function walk(col: FirebaseFirestore.CollectionReference, out: Line[]) {
  // listDocuments 也會列出「本身不存在、但有子集合」的文件
  for (const ref of await col.listDocuments()) {
    const [snap, subs] = await Promise.all([ref.get(), ref.listCollections()]);
    if (snap.exists) out.push({ path: ref.path, data: encode(snap.data()) });
    for (const sub of subs) await walk(sub, out);
  }
}

export async function createBackup(projectId: string | null): Promise<Backup> {
  const docs: Line[] = [];
  const collections: Record<string, number> = {};
  for (const col of await db.listCollections()) {
    const before = docs.length;
    await walk(col, docs);
    collections[col.id] = docs.length - before;
  }
  const authUsers: UserImportRecord[] = [];
  let token: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, token);
    for (const u of page.users) {
      // 只備份還原所需的欄位，不含密碼雜湊（網站只用 Google 登入）
      authUsers.push(JSON.parse(JSON.stringify({
        uid: u.uid, email: u.email, emailVerified: u.emailVerified, displayName: u.displayName, photoURL: u.photoURL, disabled: u.disabled,
        metadata: { creationTime: u.metadata.creationTime, lastSignInTime: u.metadata.lastSignInTime },
        providerData: u.providerData.filter((p) => p.providerId !== "password").map((p) => ({ uid: p.uid, providerId: p.providerId, email: p.email, displayName: p.displayName, photoURL: p.photoURL })),
      })));
    }
    token = page.pageToken;
  } while (token);
  return { meta: { version: 1, createdAt: new Date().toISOString(), projectId, collections, docs: docs.length, authUsers: authUsers.length }, docs, authUsers };
}

/* ---------- 檔案 ---------- */
export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export function pack(b: Backup, passphrase?: string): Buffer {
  const lines = [JSON.stringify(b.meta), ...b.authUsers.map((u) => JSON.stringify({ auth: u })), ...b.docs.map((d) => JSON.stringify(d))];
  const zipped = gzipSync(lines.join("\n"));
  if (!passphrase) return zipped;
  const salt = randomBytes(16), iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", scryptSync(passphrase, salt, 32), iv);
  const body = Buffer.concat([cipher.update(zipped), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function unpack(file: Buffer, passphrase?: string): Backup {
  let zipped = file;
  if (file.subarray(0, MAGIC.length).equals(MAGIC)) {
    if (!passphrase) throw new Error("這是加密的備份，請設定 BACKUP_PASSPHRASE");
    const p = MAGIC.length;
    const decipher = createDecipheriv("aes-256-gcm", scryptSync(passphrase, file.subarray(p, p + 16), 32), file.subarray(p + 16, p + 28));
    decipher.setAuthTag(file.subarray(p + 28, p + 44));
    try {
      zipped = Buffer.concat([decipher.update(file.subarray(p + 44)), decipher.final()]);
    } catch {
      throw new Error("無法解密：密碼錯誤或檔案損壞");
    }
  }
  const [head, ...rest] = gunzipSync(zipped).toString("utf-8").split("\n").map((l) => JSON.parse(l));
  if (head?.version !== 1) throw new Error("備份格式不正確");
  const authUsers = rest.filter((l) => l.auth && !l.path).map((l) => l.auth);
  const docs = rest.filter((l) => l.path);
  if (docs.length !== head.docs || authUsers.length !== head.authUsers) throw new Error("備份內容不完整（筆數不符）");
  return { meta: head, docs, authUsers };
}

/* ---------- 還原 ---------- */
export interface RestorePlan {
  create: number;
  overwrite: number;
  docs: Line[];
}
/** 只比對，不寫入。only：只還原這些最上層集合 */
export async function planRestore(b: Backup, only?: string[]): Promise<RestorePlan> {
  const docs = b.docs.filter((d) => !only?.length || only.includes(d.path.split("/")[0]));
  let overwrite = 0;
  for (let i = 0; i < docs.length; i += 300) {
    const snaps = await db.getAll(...docs.slice(i, i + 300).map((d) => db.doc(d.path)), { fieldMask: [] });
    overwrite += snaps.filter((s) => s.exists).length;
  }
  return { create: docs.length - overwrite, overwrite, docs };
}
/** 寫入備份內容（整份覆寫同路徑的文件；備份後才新增的文件不會刪除） */
export async function applyRestore(docs: Line[]) {
  const writer = db.bulkWriter();
  const failed: string[] = [];
  for (const d of docs) writer.set(db.doc(d.path), decode(d.data) as DocumentData).catch(() => failed.push(d.path));
  await writer.close();
  if (failed.length) throw new Error(`${failed.length} 筆文件還原失敗，例如 ${failed[0]}`);
}
export async function restoreAuthUsers(users: UserImportRecord[]) {
  const missing: UserImportRecord[] = [];
  for (const u of users) if (!(await getAuth().getUser(u.uid).catch(() => null))) missing.push(u);
  for (let i = 0; i < missing.length; i += 1000) {
    const r = await getAuth().importUsers(missing.slice(i, i + 1000));
    if (r.failureCount) throw new Error(`${r.failureCount} 個登入帳號還原失敗：${r.errors[0]?.error.message}`);
  }
  return missing.length;
}
