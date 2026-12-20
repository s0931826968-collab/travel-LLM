import { ApiError, GoogleGenAI } from "@google/genai";
import { config } from "./config.js";
import { childLogger } from "./logger.js";

const log = childLogger("embeddings");

/**
 * Embedding：改用 Gemini Embedding API（gemini-embedding-001），伺服器不再載入本機模型。
 *  - 輸出 384 維（outputDimensionality），與 Firestore 既有的向量索引相同，不用重建索引
 *  - 景點資料用 RETRIEVAL_DOCUMENT、使用者問題用 RETRIEVAL_QUERY
 *  - 縮減維度後的向量不是單位長度，這裡統一正規化
 *  - 每次呼叫有逾時，429／5xx／逾時會有限次數重試（指數退避）；仍失敗就丟出錯誤，
 *    由檢索端改用關鍵字搜尋，絕不改載入本機大型模型
 * 金鑰沿用 GEMINI_API_KEY。
 */
export const EMBEDDING_DIM = 384;
export type EmbedTask = "query" | "document";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const TASK_TYPE: Record<EmbedTask, string> = { query: "RETRIEVAL_QUERY", document: "RETRIEVAL_DOCUMENT" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 可以重試的錯誤：額度暫時用完、伺服器忙碌、逾時或網路中斷 */
export function isRetryable(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 429 || err.status >= 500;
  const name = (err as Error)?.name;
  return name === "TimeoutError" || name === "AbortError" || /fetch failed|ECONNRESET|ETIMEDOUT/i.test(String((err as Error)?.message));
}

const normalize = (v: number[]) => {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
};

/** 一次產生多筆向量（最多 100 筆，景點資料遷移時使用） */
export async function embedMany(texts: string[], task: EmbedTask = "document"): Promise<number[][]> {
  if (!texts.length) return [];
  const attempts = config.embeddingRetries + 1;
  for (let i = 0; ; i++) {
    const start = Date.now();
    try {
      const res = await ai.models.embedContent({
        model: config.embeddingModel,
        contents: texts,
        config: {
          taskType: TASK_TYPE[task],
          outputDimensionality: EMBEDDING_DIM,
          abortSignal: AbortSignal.timeout(config.embeddingTimeoutMs),
        },
      });
      const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
      if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIM)) {
        throw new Error(`Embedding 回傳格式不正確（${vectors.length} 筆，維度 ${vectors[0]?.length ?? 0}）`);
      }
      log.debug({ ms: Date.now() - start, count: texts.length, task }, "Embedded");
      return vectors.map(normalize);
    } catch (err) {
      if (i + 1 >= attempts || !isRetryable(err)) {
        log.warn({ err: (err as Error).message, task, attempt: i + 1 }, "Embedding failed");
        throw err;
      }
      // 指數退避：0.5 秒、1.5 秒…（加一點隨機，避免同時重試）
      const wait = 500 * 3 ** i + Math.random() * 250;
      log.info({ attempt: i + 1, waitMs: Math.round(wait), err: (err as Error).message }, "Embedding retry");
      await sleep(wait);
    }
  }
}

/** 使用者問題的向量快取（同樣的問題不重複呼叫 API；最多 200 筆，約 0.6 MB） */
const queryCache = new Map<string, number[]>();
const QUERY_CACHE_MAX = 200;

export async function embed(text: string, task: EmbedTask = "document"): Promise<number[]> {
  const key = task === "query" ? text.trim() : "";
  if (key && queryCache.has(key)) {
    const v = queryCache.get(key)!;
    queryCache.delete(key); // 移到最新
    queryCache.set(key, v);
    return v;
  }
  const [v] = await embedMany([text], task);
  if (key) {
    queryCache.set(key, v);
    if (queryCache.size > QUERY_CACHE_MAX) queryCache.delete(queryCache.keys().next().value!);
  }
  return v;
}
