import { TRAVEL_SCOPE } from "./travelGuard.js";
import { ApiError, type Content, type ThinkingLevel } from "@google/genai";
import { estimateTokens, trimHistory, type AiUsage } from "./aiBudget.js";
import { config } from "./config.js";
import { withRetry } from "./errors.js";
import { ai } from "./genai.js";
import { childLogger } from "./logger.js";
import { toDocumentText, type RetrievedDoc } from "./rag.js";

const log = childLogger("llm");

const SYSTEM_PROMPT = `你是「旅途小幫手」，一個友善、專業的旅遊規劃助理，使用繁體中文回答。

${TRAVEL_SCOPE}
若要求與旅遊無關，只用指定語言簡短婉拒並引導回旅遊，不回答原題。
每次使用者提問時，系統會在 <documents> 中附上從景點資料庫檢索到的資料。請遵守：
1. 優先根據 <documents> 的內容回答。【】只能用來標示 <documents> 中每筆「景點：」後面的名稱，例如【京都】；景點裡的地標、店家，以及不在 <documents> 的地點，都不能加【】。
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
  usage: AiUsage;
}

export interface TripContext {
  destination: string;
  outline: string;
}

export function buildUserMessage(question: string, docs: RetrievedDoc[], trip?: TripContext): string {
  const docBlocks = docs
    .map((d, i) => `<document index="${i + 1}" id="${d.id}">\n${toDocumentText(d)}\n</document>`)
    .join("\n");
  return `<documents>\n${docBlocks || "（沒有檢索到相關資料）"}\n</documents>\n\n${trip ? `<current_trip>\n目的地：${trip.destination}\n${trip.outline}\n</current_trip>\n（以上是使用者目前的行程，只在與問題有關時參考）\n\n` : ""}使用者問題：${question}`;
}

/**
 * 呼叫 Gemini 產生回答（串流）。
 * onText 會在每收到一段文字時被呼叫，用來即時推送到前端。
 * onUsage 會在「已經可能產生費用」後持續更新用量，中途斷線或逾時時仍能正確結算全站額度。
 */
export async function streamAnswer(
  history: ChatTurn[],
  question: string,
  docs: RetrievedDoc[],
  onText: (delta: string) => void,
  signal?: AbortSignal,
  onUsage?: (usage: AiUsage) => void,
  trip?: TripContext,
  language: "zh-TW" | "en" = "zh-TW",
): Promise<AnswerResult> {
  const start = Date.now();
  // 輸入上限：先保留系統提示、問題與檢索資料，剩下的空間給最近的對話，較舊的對話捨棄
  const userMessage = buildUserMessage(question, docs, trip);
  // Preserve all grounding/safety rules and original source names for links.
  const systemPrompt = language === "en"
    ? SYSTEM_PROMPT.replace("使用繁體中文回答。", "Respond in English. Preserve exact source names inside 【】 so database links remain valid.")
    : SYSTEM_PROMPT;
  const fixed = estimateTokens(systemPrompt) + estimateTokens(userMessage);
  const kept = trimHistory(history, config.aiMaxInputTokensChat - fixed);
  const inputEstimate = fixed + kept.reduce((n, t) => n + estimateTokens(t.content), 0);
  // Gemini 的角色名稱是 "user" / "model"
  const contents: Content[] = [
    ...kept.map((t) => ({
      role: t.role === "assistant" ? "model" : "user",
      parts: [{ text: t.content }],
    })),
    { role: "user", parts: [{ text: userMessage }] },
  ];

  let usage: AiUsage = { inputTokens: inputEstimate, outputTokens: 0, thinkingTokens: 0 };
  onUsage?.(usage); // 送出後就可能計費，使用者馬上斷線也要算
  // 只在串流開始前重試（429／5xx）；開始輸出後不重試，避免回答重複
  const stream = await withRetry(
    () =>
      ai.models.generateContentStream({
        model: config.geminiModel,
        contents,
        config: {
          systemInstruction: systemPrompt,
          maxOutputTokens: config.aiMaxOutputTokensChat,
          thinkingConfig: { thinkingLevel: config.geminiThinkingLevel as ThinkingLevel },
          abortSignal: signal,
        },
      }),
    { signal, onRetry: (err, attempt, waitMs) => log.warn({ err: (err as Error).message, attempt, waitMs }, "Gemini busy, retrying chat") },
  );

  let text = "";
  let stopReason: string | null = null;
  let model: string = config.geminiModel;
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
    const meta = chunk.usageMetadata;
    usage = meta
      ? { inputTokens: meta.promptTokenCount ?? usage.inputTokens, outputTokens: meta.candidatesTokenCount ?? 0, thinkingTokens: meta.thoughtsTokenCount ?? 0 }
      : { ...usage, outputTokens: Math.max(usage.outputTokens, estimateTokens(text)) };
    onUsage?.(usage);
  }

  const result: AnswerResult = { text, stopReason: stopReason ?? blockReason ?? null, model, usage };
  log.info({ ms: Date.now() - start, ...result, text: undefined, chars: text.length, droppedTurns: history.length - kept.length }, "Gemini answered");

  const append = (msg: string) => {
    onText(msg);
    result.text += msg;
  };
  if (!text && (blockReason || stopReason === "SAFETY")) {
    // 被安全機制擋下（沒有產生任何文字）時，給使用者一句說明
    log.warn({ blockReason, stopReason }, "Gemini blocked the request");
    append(language === "en" ? "Sorry, I cannot answer that question. Try asking in a different way." : "抱歉，這個問題我無法回答，換個方式問問看吧。");
  } else if (stopReason === "MAX_TOKENS") {
    // 達到單次輸出上限（思考 token 也算在內，所以可能一個字都沒有）
    append(language === "en" ? (text ? "\n\n(Response length limit reached. Ask me to continue.)" : "The response exceeds the length limit. Try breaking your request into smaller questions.") : (text ? "\n\n（回答已達長度上限，可以請我「繼續」。）" : "這個問題太複雜，回答超過長度上限，請拆成幾個小問題再試一次。"));
  }
  return result;
}

export { ApiError };
