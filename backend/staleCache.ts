/**
 * 「過期可用」快取：資料來源暫時失敗時，繼續使用上一份成功的資料，而不是讓請求失敗。
 *  - 同時有多個請求時只載入一次
 *  - 失敗後隔 retryMs 才再試，避免資料庫故障時每個請求都卡住
 *  - invalidate() 後的下一次一定重新載入（載入途中被 invalidate 的結果不會當成最新）
 */
export function createStaleCache<T>({ load, ttlMs, retryMs = 10_000, onStale, now = Date.now }: { load: () => Promise<T>; ttlMs: number; retryMs?: number; onStale?: (err: unknown) => void; now?: () => number }) {
  let entry: { data: T } | null = null;
  let freshUntil = 0;
  let version = 0;
  let pending: { version: number; promise: Promise<T> } | null = null;

  async function refresh(v: number): Promise<T> {
    try {
      const data = await load();
      if (v === version) {
        entry = { data };
        freshUntil = now() + ttlMs;
      }
      return data;
    } catch (err) {
      if (!entry) throw err;
      if (v === version) freshUntil = now() + retryMs;
      onStale?.(err);
      return entry.data;
    }
  }

  return {
    async get(): Promise<T> {
      if (entry && now() < freshUntil) return entry.data;
      if (pending?.version !== version) {
        const mine = { version, promise: refresh(version) };
        pending = mine;
        const clear = () => { if (pending === mine) pending = null; };
        mine.promise.then(clear, clear);
      }
      return pending!.promise;
    },
    /** 標記為過期（保留舊資料，重新載入失敗時還能用） */
    invalidate() {
      version++;
      freshUntil = 0;
    },
  };
}
