import { ApiError } from "@google/genai";

/** 把 Gemini / 逾時錯誤轉成給使用者看的中文訊息 */
export function aiErrorMessage(err: unknown): string {
  if (err instanceof Error && err.name === "TimeoutError") return "AI 回應逾時，請再試一次。";
  if (err instanceof ApiError) {
    if (err.status === 400 || err.status === 401 || err.status === 403)
      return "Gemini API 驗證失敗或請求無效，請檢查 GEMINI_API_KEY 與 GEMINI_MODEL。";
    if (err.status === 404) return "找不到指定的 Gemini 模型，請檢查 GEMINI_MODEL（可執行 npm run models 查詢）。";
    if (err.status === 429) return "請求太頻繁或超過免費額度，請稍後再試。";
    if (err.status === 500 || err.status === 503) return "Gemini 目前使用量過高、暫時無法回應，請稍等一下再試一次。";
    return `Gemini API 錯誤 (${err.status})`;
  }
  return "伺服器發生錯誤，請稍後再試。";
}

/** Gemini 暫時性錯誤（額度暫時用完 429、伺服器忙碌 5xx），值得稍後重試 */
export function isTransient(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 429 || err.status >= 500);
}

/**
 * 有限次數重試＋指數退避（預設最多重試 2 次：約 2 秒、6 秒後）。
 * 只重試暫時性錯誤；使用者離開或逾時（signal 中止）就立刻停止。
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  { signal, retries = 2, baseMs = 2000, onRetry }: { signal?: AbortSignal; retries?: number; baseMs?: number; onRetry?: (err: unknown, attempt: number, waitMs: number) => void } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !isTransient(err) || signal?.aborted) throw err;
      const waitMs = baseMs * 3 ** attempt + Math.random() * 300;
      onRetry?.(err, attempt + 1, Math.round(waitMs));
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, waitMs);
        signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
      });
    }
  }
}
