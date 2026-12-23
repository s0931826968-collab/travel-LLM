/**
 * Gemini 用戶端（全站共用）。
 * AI_MOCK=1 時改用假的 Gemini：不連網、不需要金鑰、不產生費用，給整合測試與壓力測試使用。
 * 正式環境（Render 或 NODE_ENV=production）禁止開啟，避免使用者拿到假資料。
 */
import { GoogleGenAI } from "@google/genai";
import { tokenize } from "./keywordSearch.js";
import { childLogger } from "./logger.js";

const log = childLogger("genai");
export const AI_MOCK = /^(1|true)$/i.test(process.env.AI_MOCK ?? "");
if (AI_MOCK && (process.env.RENDER || process.env.NODE_ENV === "production")) {
  throw new Error("AI_MOCK 只能用在測試環境，正式環境不能開啟");
}

type Client = Pick<GoogleGenAI, "models">;

/** 字詞雜湊向量：相同字詞越多越相近，足以測試檢索流程（不代表真實品質） */
function mockVector(text: string, dim: number): number[] {
  const v = Array.from({ length: dim }, () => 0);
  for (const t of tokenize(text)) {
    let hash = 7;
    for (const c of t) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    v[hash % dim] += 1;
  }
  if (!v.some(Boolean)) v[0] = 1;
  return v;
}

const MOCK_PLAN = {
  destination: "測試目的地", destinationId: null, duration: 1, travelers: 2, estimatedBudget: 5000, summary: "模擬行程", tips: ["這是測試資料"],
  days: [{ day: 1, title: "模擬第一天", activities: [{ placeId: null, kind: "sight", time: "09:00", name: "模擬景點", description: "測試用", durationMinutes: 60, estimatedCost: 0, transport: null, transportMinutes: null }] }],
};

function createMock(): Client {
  const delay = () => new Promise((r) => setTimeout(r, Number(process.env.AI_MOCK_DELAY_MS || 20)));
  const usageMetadata = { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 50 };
  const models = {
    async generateContent(req: { config?: { responseJsonSchema?: { properties?: Record<string, unknown> } } }) {
      await delay();
      // 只重新規劃一天時，格式是「一天」而不是整份行程
      const oneDay = Boolean(req.config?.responseJsonSchema?.properties?.activities);
      return { text: JSON.stringify(oneDay ? MOCK_PLAN.days[0] : MOCK_PLAN), modelVersion: "mock", usageMetadata, candidates: [{ finishReason: "STOP" }] };
    },
    async generateContentStream() {
      await delay();
      return (async function* () {
        yield { text: "這是模擬回答，", modelVersion: "mock" };
        await delay();
        yield { text: "不會呼叫 Gemini。", modelVersion: "mock", usageMetadata, candidates: [{ finishReason: "STOP" }] };
      })();
    },
    async embedContent({ contents, config }: { contents: string[]; config: { outputDimensionality: number } }) {
      return { embeddings: contents.map((t) => ({ values: mockVector(t, config.outputDimensionality) })) };
    },
  };
  log.warn("AI_MOCK is on: Gemini is replaced by a fake client");
  return { models } as unknown as Client;
}

// 金鑰來源：環境變數 GEMINI_API_KEY（到 https://aistudio.google.com/apikey 申請）
export const ai: Client = AI_MOCK ? createMock() : new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
