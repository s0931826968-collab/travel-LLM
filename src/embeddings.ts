import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import { config } from "./config.js";
import { childLogger } from "./logger.js";

const log = childLogger("embeddings");

/**
 * 在本機產生 embedding（不需要額外的 API 金鑰）。
 * 預設模型支援繁體中文、英文、日文等 50+ 種語言，輸出 384 維向量。
 * 第一次執行會下載模型（約 120MB），之後會快取。
 * 套件與模型都在第一次需要時才載入（約佔 400 MB 記憶體），只瀏覽網站時不會佔用。
 */
export const EMBEDDING_DIM = 384;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

function getExtractor(): Promise<FeatureExtractionPipeline> {
  if (!extractorPromise) {
    const start = Date.now();
    log.info({ model: config.embeddingModel }, "Loading embedding model...");
    extractorPromise = import("@huggingface/transformers")
      .then(({ pipeline }) => pipeline("feature-extraction", config.embeddingModel, { dtype: "q8" }))
      .then(
      (p) => {
        log.info({ ms: Date.now() - start }, "Embedding model ready");
        return p as FeatureExtractionPipeline;
      },
    );
    // 載入失敗時允許下次重試
    extractorPromise.catch(() => { extractorPromise = null; });
  }
  return extractorPromise;
}

export async function embed(text: string): Promise<number[]> {
  const extractor = await getExtractor();
  const output = await extractor(text, { pooling: "mean", normalize: true });
  return Array.from(output.data as Float32Array);
}
