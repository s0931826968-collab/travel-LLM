import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { childLogger } from "./logger.js";
import { toDocumentText, type RetrievedDoc } from "./rag.js";

const log = childLogger("llm");

// 憑證來源依序：ANTHROPIC_API_KEY → ANTHROPIC_AUTH_TOKEN → `ant auth login` 的登入設定
const client = new Anthropic();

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
  usage: { inputTokens: number; outputTokens: number };
}

function buildUserMessage(question: string, docs: RetrievedDoc[]): string {
  const docBlocks = docs
    .map((d, i) => `<document index="${i + 1}" id="${d.id}">\n${toDocumentText(d)}\n</document>`)
    .join("\n");
  return `<documents>\n${docBlocks || "（沒有檢索到相關資料）"}\n</documents>\n\n使用者問題：${question}`;
}

/**
 * 呼叫 Claude 產生回答（串流）。
 * onText 會在每收到一段文字時被呼叫，用來即時推送到前端。
 */
export async function streamAnswer(
  history: ChatTurn[],
  question: string,
  docs: RetrievedDoc[],
  onText: (delta: string) => void,
): Promise<AnswerResult> {
  const start = Date.now();
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: buildUserMessage(question, docs) },
  ];

  const stream = client.beta.messages.stream({
    model: config.claudeModel,
    max_tokens: 64000,
    system: SYSTEM_PROMPT,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    // 若模型的安全機制拒答，API 會自動改用合適的備援模型重跑
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages,
  });

  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      onText(event.delta.text);
    }
  }

  const final = await stream.finalMessage();
  const text = final.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  const result: AnswerResult = {
    text,
    stopReason: final.stop_reason,
    model: final.model,
    usage: { inputTokens: final.usage.input_tokens, outputTokens: final.usage.output_tokens },
  };

  log.info({ ms: Date.now() - start, ...result, text: undefined, chars: text.length }, "Claude answered");
  if (final.stop_reason === "refusal") {
    log.warn({ stopDetails: final.stop_details }, "Claude refused the request");
  }
  return result;
}

export { Anthropic };
