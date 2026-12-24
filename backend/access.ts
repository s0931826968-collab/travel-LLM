/**
 * 會員等級與權限
 *  - 訪客（guest）：沒有登入的使用者，以 IP 雜湊計算每日次數（不保存原始 IP）
 *  - 一般（normal）：登入後的預設等級
 *  - VIP（vip）：由管理員在後台設定
 * 每個等級的「每日 AI 次數」與「功能開關」存在 Firestore settings/tiers，可在後台調整；沒設定時用預設值。
 * 帳號的等級、停用狀態、後台指派的管理員，存在 users/{uid} 的 tier / disabled / isAdmin 欄位。
 */
import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";
import { count } from "./metrics.js";

const log = childLogger("access");

export const TIERS = ["guest", "normal", "vip"] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABELS: Record<Tier, string> = { guest: "訪客", normal: "一般會員", vip: "VIP 會員" };

/** 可開關的功能（plan、chat、share 由後端強制；pdf 在前端隱藏或停用按鈕） */
export const FEATURES = ["plan", "chat", "pdf", "share"] as const;
export type Feature = (typeof FEATURES)[number];
export const FEATURE_LABELS: Record<Feature, string> = { plan: "AI 行程規劃", chat: "AI 旅遊問答", pdf: "匯出 PDF／列印", share: "分享行程連結" };

const PolicySchema = z.object({
  /** 每日 AI 使用次數（行程規劃＋問答合計）；null 代表不限 */
  aiPerDay: z.number().int().min(0).max(100_000).nullable(),
  features: z.object(Object.fromEntries(FEATURES.map((f) => [f, z.boolean()])) as Record<Feature, z.ZodBoolean>),
});
export const PoliciesSchema = z.object(Object.fromEntries(TIERS.map((t) => [t, PolicySchema])) as Record<Tier, typeof PolicySchema>);
export type Policy = z.infer<typeof PolicySchema>;
export type Policies = z.infer<typeof PoliciesSchema>;

export const DEFAULT_POLICIES: Policies = {
  guest: { aiPerDay: 5, features: { plan: true, chat: true, pdf: false, share: false } },
  normal: { aiPerDay: 30, features: { plan: true, chat: true, pdf: true, share: true } },
  vip: { aiPerDay: null, features: { plan: true, chat: true, pdf: true, share: true } },
};

const settingsRef = () => db.collection(COLLECTIONS.settings).doc("tiers");
let policyCache: { at: number; data: Policies } | null = null;

export async function getPolicies(): Promise<Policies> {
  if (policyCache && Date.now() - policyCache.at < 30_000) return policyCache.data;
  const snap = await settingsRef().get();
  const raw = snap.data()?.policies ?? {};
  // 與預設值合併，之後新增功能時舊設定也能正常運作
  const data = Object.fromEntries(
    TIERS.map((t) => [t, { aiPerDay: raw[t]?.aiPerDay !== undefined ? raw[t].aiPerDay : DEFAULT_POLICIES[t].aiPerDay, features: { ...DEFAULT_POLICIES[t].features, ...(raw[t]?.features ?? {}) } }]),
  ) as Policies;
  policyCache = { at: Date.now(), data };
  return data;
}

export async function savePolicies(policies: Policies, by: string) {
  await settingsRef().set({ policies, updatedAt: FieldValue.serverTimestamp(), updatedBy: by });
  policyCache = null;
}

/* ---------------- 帳號狀態（快取 20 秒，減少每次請求的讀取） ---------------- */

export interface AccountMeta {
  tier: "normal" | "vip";
  isAdmin: boolean;
  disabled: boolean;
}
const metaCache = new Map<string, { at: number; meta: AccountMeta }>();

export async function getMeta(uid: string): Promise<AccountMeta> {
  const hit = metaCache.get(uid);
  if (hit && Date.now() - hit.at < 20_000) return hit.meta;
  const d = (await db.collection(COLLECTIONS.users).doc(uid).get()).data() ?? {};
  const meta: AccountMeta = { tier: d.tier === "vip" ? "vip" : "normal", isAdmin: d.isAdmin === true, disabled: d.disabled === true };
  metaCache.set(uid, { at: Date.now(), meta });
  return meta;
}
export const forgetMeta = (uid: string) => metaCache.delete(uid);

export const isEnvAdmin = (email: string | null | undefined) => Boolean(email && config.adminEmails.includes(email.toLowerCase()));

/* ---------------- 每日 AI 次數 ---------------- */

/** 以台灣時間計算「今天」 */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());

/** 保留 N 天後過期的時間（backend/retention.ts 每天刪除過期資料） */
export const retentionDate = (days: number) => new Date(Date.now() + days * 86_400_000);

/** 計數用的識別：會員用 uid；訪客用 IP 加鹽雜湊（不保存原始 IP） */
export function usageKey(uid: string | null, ip: string | undefined) {
  if (uid) return `u_${uid}`;
  const hash = createHash("sha256").update(`${config.usageSalt}|${ip ?? "unknown"}`).digest("hex").slice(0, 24);
  return `g_${hash}`;
}

const usageRef = (key: string, day = today()) => db.collection(COLLECTIONS.usage).doc(`${day}_${key}`);

export async function usageToday(key: string): Promise<number> {
  return (await usageRef(key).get()).data()?.count ?? 0;
}

/** 用掉一次；超過上限時不計數並回傳 ok:false */
export async function consume(key: string, limit: number | null, uid: string | null) {
  const ref = usageRef(key);
  return db.runTransaction(async (tx) => {
    const count = (await tx.get(ref)).data()?.count ?? 0;
    if (limit != null && count >= limit) return { ok: false as const, used: count };
    tx.set(ref, { count: count + 1, key, uid, day: today(), updatedAt: FieldValue.serverTimestamp(), expireAt: retentionDate(config.usageRetentionDays) }, { merge: true });
    return { ok: true as const, used: count + 1 };
  });
}

/** 退回一次（AI 沒有真的執行時：全站額度不足、伺服器忙碌、Gemini 回錯誤） */
export async function refund(key: string) {
  const ref = usageRef(key);
  await db.runTransaction(async (tx) => {
    const used = (await tx.get(ref)).data()?.count ?? 0;
    if (used > 0) tx.update(ref, { count: used - 1 });
  });
}

/** 刪除帳號時一併刪除該會員的使用紀錄 */
export const deleteUsageOf = (uid: string) => deleteByUid(COLLECTIONS.usage, uid);

/** 刪除某個集合中 uid 欄位是這位會員的所有文件 */
export async function deleteByUid(collection: string, uid: string) {
  const snap = await db.collection(collection).where("uid", "==", uid).select().get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
}

/** 後台列表用：今天每位會員的使用次數 */
export async function usageByUidToday(): Promise<Map<string, number>> {
  const snap = await db.collection(COLLECTIONS.usage).where("day", "==", today()).get();
  const out = new Map<string, number>();
  for (const d of snap.docs) {
    const { uid, count } = d.data();
    if (uid) out.set(uid, count ?? 0);
  }
  return out;
}

export function logDenied(reason: string, detail: Record<string, unknown>) {
  if (reason === "quota") count("aiQuota");
  log.info({ reason, ...detail }, "Access denied");
}
