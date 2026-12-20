import { ApiError, GoogleGenAI, ThinkingLevel, type Content } from "@google/genai";
import { config } from "./config.js";
import { withRetry } from "./errors.js";
import { childLogger } from "./logger.js";
import { toDocumentText, type RetrievedDoc } from "./rag.js";

const log = childLogger("llm");

// 金鑰來源：環境變數 GEMINI_API_KEY（到 https://aistudio.google.com/apikey 申請）
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const SYSTEM_PROMPT = `你是「旅途小幫手」，一個友善、專業的旅遊規劃助理，使用繁體中文回答。

每次使用者提問時，系統會在 <documents> 中附上從景點資料庫檢索到的資料。請遵守：
1. 優先根據 <documents> 的內容回答，提到資料庫中的景點時，用【景點名稱】標示。
2. 如果資料庫沒有相關資訊，可以用你的一般知識補充，但要明確說明「這部分不在我們的資料庫中」，並提醒使用者出發前再確認（例如營業時間、票價）。
3. 規劃行程時，依天數分段，考量交通動線、季節與預算。
4. 回答精簡實用，適度使用條列；不要編造具體價格或電話。`;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AnswerResult {
  text: string;
  stopReason: string | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number; thinkingTokens: number };
}

function buildUserMessage(question: string, docs: RetrievedDoc[]): string {
  const docBlocks = docs
    .map((d, i) => `<document index="${i + 1}" id="${d.id}">\n${toDocumentText(d)}\n</document>`)
    .join("\n");
  return `<documents>\n${docBlocks || "（沒有檢索到相關資料）"}\n</documents>\n\n使用者問題：${question}`;
}

/**
 * 呼叫 Gemini 產生回答（串流）。
 * onText 會在每收到一段文字時被呼叫，用來即時推送到前端。
 */
export async function streamAnswer(
  history: ChatTurn[],
  question: string,
  docs: RetrievedDoc[],
  onText: (delta: string) => void,
  signal?: AbortSignal,
): Promise<AnswerResult> {
  const start = Date.now();
  // Gemini 的角色名稱是 "user" / "model"
  const contents: Content[] = [
    ...history.map((t) => ({
      role: t.role === "assistant" ? "model" : "user",
      parts: [{ text: t.content }],
    })),
    { role: "user", parts: [{ text: buildUserMessage(question, docs) }] },
  ];

  // 只在串流開始前重試（429／5xx）；開始輸出後不重試，避免回答重複
  const stream = await withRetry(
    () =>
      ai.models.generateContentStream({
        model: config.geminiModel,
        contents,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          thinkingConfig: { thinkingLevel: config.geminiThinkingLevel as ThinkingLevel },
          abortSignal: signal,
        },
      }),
    { signal, onRetry: (err, attempt, waitMs) => log.warn({ err: (err as Error).message, attempt, waitMs }, "Gemini busy, retrying chat") },
  );

  let text = "";
  let stopReason: string | null = null;
  let model: string = config.geminiModel;
  let usage = { inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  let blockReason: string | undefined;

  for await (const chunk of stream) {
    const delta = chunk.text;
    if (delta) {
      text += delta;
      onText(delta);
    }
    stopReason = chunk.candidates?.[0]?.finishReason ?? stopReason;
    model = chunk.modelVersion ?? model;
    blockReason = chunk.promptFeedback?.blockReason ?? blockReason;
    if (chunk.usageMetadata) {
      usage = {
        inputTokens: chunk.usageMetadata.promptTokenCount ?? 0,
        outputTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
        thinkingTokens: chunk.usageMetadata.thoughtsTokenCount ?? 0,
      };
    }
  }

  const result: AnswerResult = { text, stopReason: stopReason ?? blockReason ?? null, model, usage };
  log.info({ ms: Date.now() - start, ...result, text: undefined, chars: text.length }, "Gemini answered");

  // 被安全機制擋下（沒有產生任何文字）時，給使用者一句說明
  if (!text && (blockReason || stopReason === "SAFETY")) {
    log.warn({ blockReason, stopReason }, "Gemini blocked the request");
    const msg = "抱歉，這個問題我無法回答，換個方式問問看吧。";
    onText(msg);
    result.text = msg;
  }
  return result;
}

export { ApiError };
