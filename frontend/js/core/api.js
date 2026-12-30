import { locale, translateUi } from "./i18n.js";
/** 後端 API 呼叫（所有金鑰都在後端，前端不接觸） */
import { toast } from "./toast.js";
import { createWaker } from "./wake.js";

/** 部署時寫在 index.html 的設定：前後端分離時 api-base 是後端網址，static-catalog 是 CDN 上的景點目錄 */
const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content.trim() ?? "";
const API_BASE = meta("api-base").replace(/\/+$/, "");
const STATIC_CATALOG = meta("static-catalog");

let closeNotice = null;
const waker = createWaker({
  // 和後端同一個網址時，網頁打得開就代表後端醒著
  awake: !API_BASE,
  ping: async () => {
    const res = await fetch(`${API_BASE}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(75_000) });
    await res.text(); // 要讀完內容，瀏覽器才會釋放連線
    return res.ok;
  },
  onSlow: () => {
    closeNotice = toast(STATIC_CATALOG ? translateUi("伺服器啟動中，約需 1 分鐘。你可以先瀏覽景點，AI 與登入稍後就能使用。") : translateUi("伺服器啟動中，約需 1 分鐘，請稍候…"), { type: "info", duration: 130_000 });
  },
  onDone: (ok) => {
    if (!closeNotice) return;
    closeNotice();
    closeNotice = null;
    toast(ok ? translateUi("伺服器已就緒") : translateUi("伺服器暫時無法連線，請稍後再試"), { type: ok ? "success" : "error" });
  },
});
/** 預熱：打開網站或回到分頁時先叫醒後端，等使用者要用 AI 時就不必等 */
export const prewarm = () => waker.ready().catch(() => {});

function apiErrorMessage(data, fallback) {
  if (locale === "en" && data?.code === "quota") return "Today's AI request allowance is exhausted. Please try again tomorrow.";
  if (locale === "en" && data?.code === "global_quota") return "Today's site-wide AI allowance is exhausted. Other features remain available; try AI again tomorrow.";
  return typeof data?.error === "string" ? translateUi(data.error) : fallback;
}

async function request(path, options = {}) {
  await waker.ready(options.signal);
  const res = await fetch(API_BASE + path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  let data = null;
  if (res.ok) waker.touch();
  try {
    data = await res.json();
  } catch {
    /* 非 JSON */
  }
  if (!res.ok) {
    const err = new Error(apiErrorMessage(data, translateUi("伺服器錯誤（@0@）", [res.status])));
    err.status = res.status;
    throw err;
  }
  return data;
}

/** 由 auth.js 設定：回傳目前登入使用者的 Firebase ID Token */
let tokenProvider = null;
export function setTokenProvider(fn) {
  tokenProvider = fn;
}
async function authed(path, options = {}) {
  const token = await tokenProvider?.();
  if (!token) {
    const err = new Error(translateUi("請先登入"));
    err.status = 401;
    throw err;
  }
  return request(path, { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` } });
}
const json = (method, body) => ({ method, body: JSON.stringify(body) });
/** 有登入就帶上 token（AI 功能依會員等級計算次數），沒登入就當訪客 */
async function optionalAuthHeaders() {
  const token = await Promise.resolve(tokenProvider?.()).catch(() => null);
  return token ? { Authorization: `Bearer ${token}` } : {};
}
/** 通知其他地方（例如剩餘次數）AI 用掉一次 */
const aiUsed = () => window.dispatchEvent(new CustomEvent("ai:used"));

let destPromise = null;

export const api = {
  /** 前端設定（Firebase 網頁設定，不含任何密鑰） */
  config: () => request("/api/config"),
  /* ---- 會員資料（需登入） ---- */
  me: () => authed("/api/me"),
  importLocal: (body) => authed("/api/me/import", json("POST", body)),
  saveState: (patch) => authed("/api/me/state", json("PUT", patch)),
  saveTrip: (trip) => authed(`/api/me/trips/${encodeURIComponent(trip.id)}`, json("PUT", trip)),
  deleteTrip: (id) => authed(`/api/me/trips/${encodeURIComponent(id)}`, { method: "DELETE" }),
  deleteMe: () => authed("/api/me", { method: "DELETE" }),
  /** 分享行程：存到伺服器，回傳短網址的代碼 { id } */
  createShare: (trip, signal) => authed("/api/me/shares", { ...json("POST", trip), signal }),
  updateProfile: (body) => authed("/api/me/profile", json("PUT", body)),
  deleteAccount: () => authed("/api/me/account", { method: "DELETE" }),
  /* ---- 管理後台（需管理員權限） ---- */
  admin: {
    list: () => authed("/api/admin/destinations"),
    create: (body) => authed("/api/admin/destinations", json("POST", body)),
    update: (id, body) => authed(`/api/admin/destinations/${encodeURIComponent(id)}`, json("PUT", body)),
    remove: (id) => authed(`/api/admin/destinations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    trash: () => authed("/api/admin/trash"),
    restore: (id) => authed(`/api/admin/trash/${encodeURIComponent(id)}/restore`, json("POST", {})),
    setFeatured: (ids) => authed("/api/admin/featured", json("PUT", { ids })),
    lookup: (body) => authed("/api/admin/lookup", json("POST", body)),
    autoLookup: (body) => authed("/api/admin/lookup/auto", json("POST", body)),
    system: () => authed("/api/admin/system"),
    audit: () => authed("/api/admin/audit?limit=50"),
    importPreview: (body) => authed("/api/admin/import/preview", json("POST", body)),
    users: () => authed("/api/admin/users"),
    updateUser: (uid, body) => authed(`/api/admin/users/${encodeURIComponent(uid)}`, json("PUT", body)),
    deleteUser: (uid, confirmEmail) => authed(`/api/admin/users/${encodeURIComponent(uid)}`, json("DELETE", { confirmEmail })),
    tiers: () => authed("/api/admin/tiers"),
    saveTiers: (policies) => authed("/api/admin/tiers", json("PUT", policies)),
  },
  /** 目前的會員等級、可用功能與今日 AI 次數（訪客也可呼叫） */
  async access() {
    return request("/api/access", { headers: await optionalAuthHeaders() });
  },

  /**
   * 所有景點（快取在記憶體，失敗時下次重試）。
   * 有 CDN 靜態目錄時先用它（後端休眠時也能立即顯示），同時在背景向後端拿最新版，下次換頁就會用到。
   */
  destinations({ refresh = false } = {}) {
    if (!destPromise || refresh) {
      const latest = () => request("/api/destinations", refresh ? { cache: "reload" } : {});
      if (STATIC_CATALOG && !refresh) {
        const fresh = latest();
        fresh.then((list) => { destPromise = Promise.resolve(list); }, () => {});
        destPromise = fetch(STATIC_CATALOG)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(translateUi("靜態目錄 @0@", [r.status])))))
          .catch(() => fresh);
      } else {
        destPromise = latest();
      }
      const current = destPromise;
      current.catch(() => { if (destPromise === current) destPromise = null; });
    }
    return destPromise;
  },
  async destination(id) {
    const all = await api.destinations().catch(() => null);
    const hit = all?.find((d) => d.id === id);
    return hit ?? request(`/api/destinations/${encodeURIComponent(id)}`);
  },
  async plan(body, signal) {
    try {
      return await request("/api/plan", { method: "POST", body: JSON.stringify({ ...body, language: locale }), signal, headers: await optionalAuthHeaders() });
    } finally {
      aiUsed();
    }
  },
  placePhotos: (names) => request("/api/place-photos", json("POST", { names })),
  /** 用短網址的代碼讀取分享的行程（不用登入） */
  share: (id) => request(`/api/shares/${encodeURIComponent(id)}`),
  geocode(query, near) {
    return request("/api/geocode", { method: "POST", body: JSON.stringify({ query, near }) }).then((r) => r.result);
  },
  /** 座標 → 地名（OpenStreetMap） */
  reverseGeocode(lat, lng) {
    return request("/api/reverse-geocode", { method: "POST", body: JSON.stringify({ lat, lng }) }).then((r) => r.result);
  },

  /**
   * 串流聊天（SSE）。
   * @param {{message: string, history?: any[]}} body
   * @param {{onSources?: Function, onDelta?: Function, signal?: AbortSignal}} handlers
   * @returns {Promise<{text: string, sources: any[]}>}
   */
  async chat(body, { onSources, onDelta, signal } = {}) {
    await waker.ready(signal);
    const res = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await optionalAuthHeaders()) },
      body: JSON.stringify({ ...body, language: locale }),
      signal,
    });
    if (res.ok) waker.touch();
    aiUsed();
    if (!res.ok || !res.body) {
      let msg = translateUi("伺服器錯誤（@0@）", [res.status]);
      try {
        msg = apiErrorMessage(await res.json(), msg);
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let text = "";
    let sources = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? "";
      for (const raw of events) {
        const event = raw.match(/^event: (.*)$/m)?.[1];
        const dataLine = raw.match(/^data: (.*)$/m)?.[1];
        if (!event || !dataLine) continue;
        const data = JSON.parse(dataLine);
        if (event === "sources") {
          sources = data.sources;
          onSources?.(sources);
        } else if (event === "delta") {
          text += data.text;
          onDelta?.(text, data.text);
        } else if (event === "error") {
          throw new Error(apiErrorMessage(data, translateUi("伺服器錯誤（@0@）", [res.status])));
        }
      }
    }
    return { text, sources };
  },
};
