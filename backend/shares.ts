/**
 * 分享行程的短網址（Firestore shares/{代碼}）
 * 保存的是分享當下的行程：名稱、日期、人數與每日安排，不含預算支出、行李清單與對話。
 * 拿到網址的人不用登入就能看，所以代碼必須猜不到；到期後由 retention.ts 刪除。
 */
import { createHmac } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { deleteByUid, retentionDate } from "./access.js";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import type { SharedTrip } from "./requests.js";

const shares = () => db.collection(COLLECTIONS.shares);

/** 去掉容易看錯的 0、O、1、l、I */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ID_LENGTH = 10;
const ID = new RegExp(`^[${ALPHABET}]{${ID_LENGTH}}$`);

/**
 * 代碼由「分享者＋內容」加上密鑰算出（約 58 位元，猜不到）：
 * 同一個人重複分享同樣的行程會得到同一個網址，不會一直新增資料；行程改過再分享才會是新網址。
 */
export function shareId(uid: string | null, trip: SharedTrip): string {
  const hash = createHmac("sha256", config.usageSalt).update(`share|${uid ?? ""}|${JSON.stringify(trip)}`).digest("hex");
  let n = BigInt(`0x${hash}`);
  const base = BigInt(ALPHABET.length);
  let id = "";
  for (let i = 0; i < ID_LENGTH; i++, n /= base) id += ALPHABET[Number(n % base)];
  return id;
}

/** 建立分享並回傳代碼；再次分享同樣的內容會重新計算保存期限 */
export async function createShare(uid: string | null, trip: SharedTrip): Promise<string> {
  const id = shareId(uid, trip);
  await shares().doc(id).set({ uid, trip, sharedAt: FieldValue.serverTimestamp(), expireAt: retentionDate(config.shareRetentionDays) });
  return id;
}

/** 讀取分享的行程；代碼錯誤、不存在或已過期時回傳 null */
export async function getShare(id: string): Promise<SharedTrip | null> {
  if (!ID.test(id)) return null;
  const data = (await shares().doc(id).get()).data();
  if (!data || (data.expireAt as Timestamp).toMillis() < Date.now()) return null;
  return data.trip as SharedTrip;
}

/** 清除雲端資料或刪除帳號時，分享出去的連結一起失效 */
export const deleteSharesOf = (uid: string) => deleteByUid(COLLECTIONS.shares, uid);
