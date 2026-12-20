/** 後端 API 呼叫（所有金鑰都在後端，前端不接觸） */

async function request(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* 非 JSON */
  }
  if (!res.ok) {
    const err = new Error(data?.error || `伺服器錯誤（${res.status}）`);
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
    const err = new Error("請先登入");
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

  /** 所有景點（快取在記憶體，失敗時下次重試） */
  destinations({ refresh = false } = {}) {
    if (!destPromise || refresh) {
      destPromise = request("/api/destinations").catch((err) => {
        destPromise = null;
        throw err;
      });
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
      return await request("/api/plan", { method: "POST", body: JSON.stringify(body), signal, headers: await optionalAuthHeaders() });
    } finally {
      aiUsed();
    }
  },
  geocode(query, near) {
    return request("/api/geocode", { method: "POST", body: JSON.stringify({ query, near }) }).then((r) => r.result);
  },
  /** 座標 → 地名（OpenStreetMap） */
  reverseGeocode(lat, lng) {
    return request("/api/reverse-geocode", { method: "POST", body: JSON.stringify({ lat, lng }) }).then((r) => r.result);
  },

  /**
   * 串流聊天（SSE）。
   * @param {{message: string, history?: any[], sessionId?: string}} body
   * @param {{onSources?: Function, onDelta?: Function, signal?: AbortSignal}} handlers
   * @returns {Promise<{text: string, sources: any[], sessionId?: string}>}
   */
  async chat(body, { onSources, onDelta, signal } = {}) {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await optionalAuthHeaders()) },
      body: JSON.stringify(body),
      signal,
    });
    aiUsed();
    if (!res.ok || !res.body) {
      let msg = `伺服器錯誤（${res.status}）`;
      try {
        msg = (await res.json()).error || msg;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let text = "";
    let sources = [];
    let sessionId;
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
          sessionId = data.sessionId;
          onSources?.(sources, sessionId);
        } else if (event === "delta") {
          text += data.text;
          onDelta?.(text, data.text);
        } else if (event === "error") {
          throw new Error(data.error);
        }
      }
    }
    return { text, sources, sessionId };
  },
};
