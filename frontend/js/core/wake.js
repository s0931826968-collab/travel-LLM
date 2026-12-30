import { translateUi } from "./i18n.js";
/**
 * 後端預熱。Render 免費方案 15 分鐘沒有流量就會休眠，喚醒約需 1 分鐘；
 * 期間的請求可能得到 502，而且沒有 CORS 標頭，所以要先等 /api/health 正常才送出其他請求。
 */
const IDLE_MS = 10 * 60_000; // 超過這段時間沒有成功的回應，就當作可能已休眠
const NOTICE_MS = 2500; // 等超過這段時間才提示使用者

/**
 * @param {{ping: () => Promise<boolean>, awake?: boolean, onSlow?: () => void, onDone?: (ok: boolean) => void,
 *   now?: () => number, sleep?: (ms: number) => Promise<void>, giveUpMs?: number}} opts
 */
export function createWaker({ ping, awake = false, onSlow, onDone, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), giveUpMs = 120_000 }) {
  let lastOk = awake ? now() : -Infinity;
  let pending = null;

  async function poll() {
    const start = now();
    const timer = setTimeout(() => onSlow?.(), NOTICE_MS);
    let ok;
    try {
      while (!(ok = await ping().catch(() => false)) && now() - start < giveUpMs) await sleep(2000);
    } finally {
      clearTimeout(timer);
      pending = null;
    }
    if (ok) lastOk = now();
    onDone?.(ok);
    if (!ok) throw new Error(translateUi("伺服器暫時無法連線，請稍後再試"));
  }

  return {
    /** 收到任何回應時呼叫，代表後端醒著 */
    touch() { lastOk = now(); },
    /** 等後端可以使用；多個請求共用同一次喚醒。signal 中止時立即停止等待 */
    ready(signal) {
      if (now() - lastOk < IDLE_MS) return Promise.resolve();
      pending ??= poll();
      const wait = pending;
      if (!signal) return wait;
      wait.catch(() => {}); // 使用者先離開時，不要留下沒人處理的錯誤
      return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason);
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        wait.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
      });
    },
  };
}
