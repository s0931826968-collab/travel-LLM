/**
 * 前端資料狀態（localStorage 快取）。
 * 未登入時資料只存在這個瀏覽器；用 Google 登入後，由 cloudSync.js 同步到 Firestore（users/{uid}）。
 */
const KEY = "travel.v1";
const listeners = new Set();

const defaults = () => ({
  version: 1,
  theme: null,
  favorites: [], // 景點 id
  lists: [], // { id, name, ids: [] } 自訂收藏清單
  recent: [], // { id, at }
  prefs: null, // 測驗結果 { styles, budget, days, companion, month }
  compare: [], // 最多 3 個景點 id
  trips: [], // 見 newTrip()
});

/** 屬於使用者、會同步到雲端的資料（theme 只存在本機） */
export const USER_KEYS = ["favorites", "lists", "recent", "prefs", "compare", "trips"];
export const STATE_KEYS = ["favorites", "lists", "recent", "prefs", "compare"];

let state = load();

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null");
    return { ...defaults(), ...(raw && typeof raw === "object" ? raw : {}) };
  } catch {
    return defaults();
  }
}

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (err) {
      console.warn("無法寫入 localStorage", err);
      window.dispatchEvent(new CustomEvent("store:error"));
    }
  }, 50);
}
// 離開頁面前一定寫入
window.addEventListener("pagehide", () => {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
});
// 其他分頁修改時同步
window.addEventListener("storage", (e) => {
  if (e.key === KEY) {
    state = load();
    emit("*");
  }
});

function emit(key) {
  for (const fn of listeners) fn(key, state);
}

import { uid } from "../lib/uid.js";
export { uid };

export const store = {
  get: () => state,
  /** 訂閱變更，回傳取消訂閱函式 */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  update(key, updater) {
    state = { ...state, [key]: typeof updater === "function" ? updater(state[key]) : updater };
    persist();
    emit(key);
  },

  /** 以雲端資料取代使用者資料（登入後載入時使用） */
  replaceUserData(data) {
    const d = defaults();
    const next = { ...state };
    for (const k of USER_KEYS) next[k] = data[k] ?? d[k];
    state = next;
    persist();
    emit("*");
  },
  /** 清除使用者資料（登出時使用，避免共用電腦留下個人資料） */
  clearUserData() {
    store.replaceUserData({});
  },

  // ---------- 收藏 ----------
  isFavorite: (id) => state.favorites.includes(id),
  toggleFavorite(id) {
    const on = !state.favorites.includes(id);
    store.update("favorites", (f) => (on ? [id, ...f] : f.filter((x) => x !== id)));
    if (!on) store.update("lists", (ls) => ls.map((l) => ({ ...l, ids: l.ids.filter((x) => x !== id) })));
    return on;
  },
  createList(name) {
    const list = { id: uid("l"), name: name.trim().slice(0, 30), ids: [] };
    store.update("lists", (ls) => [...ls, list]);
    return list;
  },
  addToList(listId, ids) {
    store.update("lists", (ls) => ls.map((l) => (l.id === listId ? { ...l, ids: [...new Set([...l.ids, ...ids])] } : l)));
  },
  deleteList(listId) {
    store.update("lists", (ls) => ls.filter((l) => l.id !== listId));
  },

  // ---------- 最近瀏覽 ----------
  addRecent(id) {
    store.update("recent", (r) => [{ id, at: Date.now() }, ...r.filter((x) => x.id !== id)].slice(0, 12));
  },

  // ---------- 比較 ----------
  toggleCompare(id) {
    const has = state.compare.includes(id);
    if (!has && state.compare.length >= 3) return { ok: false, reason: "full" };
    store.update("compare", (c) => (has ? c.filter((x) => x !== id) : [...c, id]));
    return { ok: true, on: !has };
  },

  // ---------- 行程 ----------
  getTrip: (id) => state.trips.find((t) => t.id === id) ?? null,
  saveTrip(trip) {
    const t = { ...trip, updatedAt: Date.now() };
    store.update("trips", (ts) => (ts.some((x) => x.id === t.id) ? ts.map((x) => (x.id === t.id ? t : x)) : [t, ...ts]));
    return t;
  },
  deleteTrip(id) {
    store.update("trips", (ts) => ts.filter((t) => t.id !== id));
  },
  duplicateTrip(id) {
    const src = store.getTrip(id);
    if (!src) return null;
    const copy = structuredClone(src);
    copy.id = uid("t");
    copy.name = `${src.name}（副本）`;
    copy.createdAt = Date.now();
    return store.saveTrip(copy);
  },
};

/** 建立一份新行程 */
export function newTrip(partial = {}) {
  return {
    id: uid("t"),
    name: "未命名行程",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    startDate: null,
    travelers: 2,
    plan: null, // 見 backend/plan.ts 的 PlanSchema
    budget: { total: null, expenses: [] },
    checklist: [],
    messages: [], // 規劃頁的聊天紀錄
    ...partial,
  };
}
