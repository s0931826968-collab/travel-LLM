/**
 * 會員資料（Firestore）
 *
 * users/{uid}                 個人資料、收藏、收藏清單、最近瀏覽、偏好、比較清單
 * users/{uid}/trips/{tripId}  我的行程（行程內容、預算、行李清單、規劃對話）
 */
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import type { AuthUser } from "./auth.js";
import { deleteUsageOf } from "./access.js";
import { COLLECTIONS } from "./config.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";
import { deleteSharesOf } from "./shares.js";

const log = childLogger("users");
const users = () => db.collection(COLLECTIONS.users);
const tripsOf = (uid: string) => users().doc(uid).collection("trips");

const Id = z.string().min(1).max(80).regex(/^[\w-]+$/);

export const StateSchema = z.object({
  favorites: z.array(Id).max(500),
  lists: z.array(z.object({ id: Id, name: z.string().max(30), ids: z.array(Id).max(500) })).max(50),
  recent: z.array(z.object({ id: Id, at: z.number() })).max(50),
  prefs: z.record(z.string(), z.unknown()).nullable(),
  compare: z.array(Id).max(3),
});
export type UserState = z.infer<typeof StateSchema>;
const STATE_KEYS = Object.keys(StateSchema.shape) as (keyof UserState)[];
const emptyState = (): UserState => ({ favorites: [], lists: [], recent: [], prefs: null, compare: [] });

/** 行程：結構與前端 newTrip() 相同；plan 等內容較自由，只限制大小 */
export const TripSchema = z
  .object({
    id: Id,
    name: z.string().min(1).max(80),
    createdAt: z.number(),
    updatedAt: z.number(),
    startDate: z.string().max(10).nullable().optional(),
    travelers: z.number().int().min(1).max(50),
    autoName: z.boolean().optional(),
    plan: z.unknown().nullable().optional(),
    budget: z.object({ total: z.number().nullable().optional(), expenses: z.array(z.unknown()).max(500) }).passthrough().optional(),
    checklist: z.array(z.unknown()).max(300).optional(),
    messages: z.array(z.unknown()).max(80).optional(),
  })
  .passthrough()
  .refine((t) => JSON.stringify(t).length < 800_000, "行程資料太大");
export type Trip = z.infer<typeof TripSchema>;

/** Firestore 不接受 undefined，先轉成純 JSON */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function profileOf(u: AuthUser) {
  return plain({ name: u.name, email: u.email, picture: u.picture });
}

/** 會員可自行修改的資料 */
export const ProfileSchema = z.object({
  nickname: z.string().trim().max(30).nullable(),
});
export type ProfileInput = z.infer<typeof ProfileSchema>;

export interface AccountInfo {
  nickname: string | null;
  createdAt: number | null;
  lastLoginAt: number | null;
}

const millis = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : null);

export async function loadUser(u: AuthUser) {
  const ref = users().doc(u.uid);
  const [snap, trips] = await Promise.all([ref.get(), tripsOf(u.uid).get()]);
  if (!snap.exists) {
    await ref.set({ profile: profileOf(u), ...emptyState(), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    log.info({ uid: u.uid }, "User created");
  } else {
    await ref.set({ profile: profileOf(u), lastLoginAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  const data = snap.data() ?? {};
  const account: AccountInfo = {
    nickname: data.profile?.nickname ?? null,
    // 新會員的 createdAt 剛寫入、還讀不到，用現在時間顯示
    createdAt: millis(data.createdAt) ?? Date.now(),
    lastLoginAt: millis(data.lastLoginAt),
  };
  const state = emptyState();
  for (const k of STATE_KEYS) if (data[k] !== undefined) (state as Record<string, unknown>)[k] = data[k];
  return {
    account,
    state,
    trips: trips.docs.map((d) => {
      const { serverUpdatedAt: _s, ...t } = d.data();
      return t as Trip;
    }),
  };
}

export async function saveState(uid: string, patch: Partial<UserState>) {
  await users().doc(uid).set({ ...plain(patch), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

export async function saveTrip(uid: string, trip: Trip) {
  await tripsOf(uid).doc(trip.id).set({ ...plain(trip), serverUpdatedAt: FieldValue.serverTimestamp() });
}

export async function deleteTrip(uid: string, id: string) {
  await tripsOf(uid).doc(id).delete();
}

export async function updateProfile(uid: string, input: ProfileInput) {
  const nickname = input.nickname || null;
  await users().doc(uid).set({ profile: { nickname }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { nickname };
}

/**
 * 刪除帳號：雲端資料（行程、對話、收藏、分享連結）、AI 使用紀錄與 Firebase 登入帳號。
 * 登入帳號最後才刪，中途失敗時使用者還能登入重試。
 */
export async function deleteAccount(uid: string) {
  await db.recursiveDelete(users().doc(uid));
  await Promise.all([deleteUsageOf(uid), deleteSharesOf(uid)]);
  await getAuth().deleteUser(uid);
  // 刪除途中，其他分頁已通過驗證的請求可能剛好又寫入資料，再清一次
  await Promise.all([db.recursiveDelete(users().doc(uid)), deleteSharesOf(uid)]);
  log.info({ uid }, "Account deleted");
}

/** 刪除該會員在雲端的所有資料；帳號還在，所以保留等級與管理員設定（那是網站的設定，不是使用者的資料） */
export async function deleteUserData(uid: string) {
  const { tier, isAdmin, createdAt } = (await users().doc(uid).get()).data() ?? {};
  await Promise.all([db.recursiveDelete(users().doc(uid)), deleteSharesOf(uid)]);
  if (tier || isAdmin) {
    await users().doc(uid).set(Object.fromEntries(Object.entries({ tier, isAdmin, createdAt }).filter(([, v]) => v !== undefined)));
  }
  log.info({ uid }, "User data deleted");
}

/* ---------------- 第一次登入：把瀏覽器中的資料合併到雲端 ---------------- */

const uniq = <T>(arr: T[]) => [...new Set(arr)];

/** 合併規則：收藏取聯集、清單依 id 合併、最近瀏覽取較新的、偏好以雲端為主、行程取 updatedAt 較新的 */
export function mergeState(cloud: UserState, local: UserState): UserState {
  const lists = new Map(cloud.lists.map((l) => [l.id, l]));
  for (const l of local.lists) {
    const c = lists.get(l.id);
    lists.set(l.id, c ? { ...c, ids: uniq([...c.ids, ...l.ids]) } : l);
  }
  const recent = new Map<string, number>();
  for (const r of [...cloud.recent, ...local.recent]) recent.set(r.id, Math.max(recent.get(r.id) ?? 0, r.at));
  return {
    favorites: uniq([...cloud.favorites, ...local.favorites]).slice(0, 500),
    lists: [...lists.values()].slice(0, 50),
    recent: [...recent.entries()].map(([id, at]) => ({ id, at })).sort((a, b) => b.at - a.at).slice(0, 12),
    prefs: cloud.prefs ?? local.prefs,
    compare: uniq([...cloud.compare, ...local.compare]).slice(0, 3),
  };
}

export function tripsToUpload(cloud: Trip[], local: Trip[]): Trip[] {
  const byId = new Map(cloud.map((t) => [t.id, t]));
  return local.filter((t) => !byId.has(t.id) || byId.get(t.id)!.updatedAt < t.updatedAt);
}

export async function importLocal(u: AuthUser, local: { state: UserState; trips: Trip[] }) {
  const cloud = await loadUser(u);
  const state = mergeState(cloud.state, local.state);
  const upload = tripsToUpload(cloud.trips, local.trips);
  await saveState(u.uid, state);
  const batch = db.batch();
  for (const t of upload) batch.set(tripsOf(u.uid).doc(t.id), { ...plain(t), serverUpdatedAt: FieldValue.serverTimestamp() });
  await batch.commit();
  const merged = new Map(cloud.trips.map((t) => [t.id, t]));
  for (const t of upload) merged.set(t.id, t);
  log.info({ uid: u.uid, trips: upload.length, favorites: state.favorites.length }, "Imported local data");
  return { account: cloud.account, state, trips: [...merged.values()] };
}
