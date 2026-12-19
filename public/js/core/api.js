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

let destPromise = null;

export const api = {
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
  plan(body, signal) {
    return request("/api/plan", { method: "POST", body: JSON.stringify(body), signal });
  },
  geocode(query, near) {
    return request("/api/geocode", { method: "POST", body: JSON.stringify({ query, near }) }).then((r) => r.result);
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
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
