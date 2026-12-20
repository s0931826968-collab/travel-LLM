/**
 * 雲端同步：登入後把收藏、清單、最近瀏覽、偏好、比較清單與行程同步到 Firestore。
 *  - 第一次登入：瀏覽器中原有的訪客資料會合併到雲端帳號
 *  - 之後每次變更都會（短暫延遲後）寫回雲端；行程只上傳有變動的那幾筆
 *  - 登出：清除這台裝置上的個人資料
 */
import { api } from "./api.js";
import { onAuthChange } from "./auth.js";
import { STATE_KEYS, store } from "./store.js";
import { toast } from "./toast.js";
import { applyLocalChanges, snapshot } from "../lib/syncMerge.js";

const OWNER_KEY = "travel.owner"; // 目前 localStorage 快取屬於哪個帳號
let uid = null;
let applying = false;
let loading = false;
let pendingDuringLoad = false; // 登入後正在載入雲端資料：期間的變更等載入完成後再上傳
let synced = new Map(); // 已同步到雲端的行程 id → updatedAt
let stateTimer = null;
let tripTimer = null;
let status = "signed-out"; // signed-out | syncing | synced | error
const statusListeners = new Set();

export const syncStatus = () => status;
export function onSyncStatus(fn) {
  statusListeners.add(fn);
  fn(status);
  return () => statusListeners.delete(fn);
}
function setStatus(s) {
  status = s;
  for (const fn of statusListeners) fn(s);
}

/** 會員資料（暱稱、加入時間、上次登入）；未登入時為 null */
let account = null;
const accountListeners = new Set();
export const accountInfo = () => account;
export function onAccount(fn) {
  accountListeners.add(fn);
  fn(account);
  return () => accountListeners.delete(fn);
}
function setAccount(a) {
  account = a;
  for (const fn of accountListeners) fn(a);
}

const pickState = (s) => Object.fromEntries(STATE_KEYS.map((k) => [k, s[k]]));
function apply(fn) {
  applying = true;
  try {
    fn();
  } finally {
    applying = false;
  }
}

export function initCloudSync() {
  store.subscribe((key) => {
    if (applying || !uid) return;
    if (loading) {
      pendingDuringLoad = true;
      return;
    }
    if (key === "*" || STATE_KEYS.includes(key)) scheduleState();
    if (key === "*" || key === "trips") scheduleTrips();
  });
  onAuthChange(handleAuth);
}

async function handleAuth(user) {
  if (!user) {
    if (uid || localStorage.getItem(OWNER_KEY)) {
      apply(() => store.clearUserData());
      localStorage.removeItem(OWNER_KEY);
    }
    uid = null;
    loading = false;
    synced = new Map();
    setAccount(null);
    setStatus("signed-out");
    return;
  }
  if (uid === user.uid) return;
  uid = user.uid;
  loading = true;
  pendingDuringLoad = false;
  let before = snapshot(store.get(), STATE_KEYS);
  setStatus("syncing");
  try {
    const owner = localStorage.getItem(OWNER_KEY);
    const s = store.get();
    const hasGuestData = !owner && (s.favorites.length || s.trips.length || s.lists.length || s.prefs);
    let data;
    if (owner && owner !== user.uid) {
      // 快取是另一個帳號的資料：不合併，直接換成目前帳號
      apply(() => store.clearUserData());
      before = snapshot(store.get(), STATE_KEYS);
      data = await api.me();
    } else if (hasGuestData) {
      data = await api.importLocal({ state: pickState(s), trips: s.trips });
      toast(`已把這台裝置的 ${s.trips.length} 個行程、${s.favorites.length} 個收藏存到你的帳號`);
    } else {
      data = await api.me();
    }
    if (uid !== user.uid) return; // 載入期間已登出或換帳號
    // 載入期間在這台裝置做的變更：以本機為準合併回去，稍後上傳
    const during = pendingDuringLoad ? snapshot(store.get(), STATE_KEYS) : null;
    apply(() => store.replaceUserData({ ...data.state, trips: data.trips }));
    if (during) apply(() => store.replaceUserData(applyLocalChanges(store.get(), before, during, STATE_KEYS)));
    synced = new Map(data.trips.map((t) => [t.id, t.updatedAt]));
    localStorage.setItem(OWNER_KEY, user.uid);
    setAccount(data.account ?? null);
    setStatus("synced");
    if (during) {
      scheduleState();
      scheduleTrips();
    }
  } catch (err) {
    setStatus("error");
    toast(`雲端資料載入失敗：${err.message}`, { type: "error" });
  } finally {
    if (uid === user.uid) loading = false;
  }
}


function scheduleState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(pushState, 800);
}
function scheduleTrips() {
  clearTimeout(tripTimer);
  tripTimer = setTimeout(pushTrips, 1200);
}

async function pushState() {
  if (!uid) return;
  setStatus("syncing");
  try {
    await api.saveState(pickState(store.get()));
    setStatus("synced");
  } catch (err) {
    fail(err);
  }
}

async function pushTrips() {
  if (!uid) return;
  const me = uid;
  const trips = store.get().trips;
  const changed = trips.filter((t) => synced.get(t.id) !== t.updatedAt);
  const removed = [...synced.keys()].filter((id) => !trips.some((t) => t.id === id));
  if (!changed.length && !removed.length) return;
  setStatus("syncing");
  try {
    for (const t of changed) {
      await api.saveTrip(t);
      if (uid === me) synced.set(t.id, t.updatedAt);
    }
    for (const id of removed) {
      await api.deleteTrip(id);
      if (uid === me) synced.delete(id);
    }
    setStatus("synced");
  } catch (err) {
    fail(err);
  }
}

let lastErrorToast = 0;
function fail(err) {
  setStatus("error");
  if (Date.now() - lastErrorToast > 30_000) {
    lastErrorToast = Date.now();
    toast(`同步到雲端失敗，稍後會再試：${err.message}`, { type: "error" });
  }
  // 30 秒後重試
  setTimeout(() => {
    if (uid) {
      scheduleState();
      scheduleTrips();
    }
  }, 30_000);
}

/** 立即把目前資料寫到雲端（不等待延遲） */
export async function syncNow() {
  if (!uid) return;
  clearTimeout(stateTimer);
  clearTimeout(tripTimer);
  await pushState();
  await pushTrips();
}

export async function updateNickname(nickname) {
  const r = await api.updateProfile({ nickname: nickname || null });
  setAccount({ ...(account ?? {}), nickname: r.nickname });
}

/** 刪除帳號：雲端資料＋登入帳號（呼叫端之後要登出） */
export async function deleteAccount() {
  await api.deleteAccount();
  synced = new Map();
  apply(() => store.clearUserData());
}

/** 刪除雲端資料（帳號本身保留） */
export async function deleteCloudData() {
  await api.deleteMe();
  synced = new Map();
  apply(() => store.clearUserData());
}
