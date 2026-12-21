/**
 * 全站 AI 額度（費用保護）：每天所有使用者（含 VIP 與管理員）合計的請求數、輸入 token、輸出 token 上限。
 *
 * 採「先預留、後結算」：呼叫 Gemini 前，先用交易預留這次最多會用到的量；完成後改成實際用量。
 * 所以同時有很多請求也不會超過上限。伺服器在中途當掉時，預留量會留在帳上（寧可少用，不會多花）。
 * 儲存在 usage/{日期}_global，以台灣時間每天重新計算。
 */
import { FieldValue } from "firebase-admin/firestore";
import { retentionDate, today } from "./access.js";
import { notify } from "./alerts.js";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
}
export type AiKind = "chat" | "plan";

/** 保守估計 token 數：中日韓文字每字算 1、其他每 3 個字元算 1（通常比實際略高） */
export function estimateTokens(text: string): number {
  const cjk = text.match(/[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g)?.length ?? 0;
  return cjk + Math.ceil((text.length - cjk) / 3);
}

/** 只保留最近、總長不超過 maxTokens 的對話；從最新的往回收，超過就停 */
export function trimHistory<T extends { content: string }>(history: T[], maxTokens: number): T[] {
  const out: T[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    used += estimateTokens(history[i].content);
    if (used > maxTokens) break;
    out.unshift(history[i]);
  }
  return out;
}

export const tokenCaps = (kind: AiKind) =>
  kind === "chat"
    ? { input: config.aiMaxInputTokensChat, output: config.aiMaxOutputTokensChat }
    : { input: config.aiMaxInputTokensPlan, output: config.aiMaxOutputTokensPlan };

const ref = (day: string) => db.collection(COLLECTIONS.usage).doc(`${day}_global`);
export const budgetLimits = () => ({ requests: config.aiDailyRequests, inputTokens: config.aiDailyInputTokens, outputTokens: config.aiDailyOutputTokens });

export interface GlobalUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}
const read = (d: FirebaseFirestore.DocumentData | undefined): GlobalUsage => ({ requests: d?.requests ?? 0, inputTokens: d?.inputTokens ?? 0, outputTokens: d?.outputTokens ?? 0 });

export async function globalUsageToday() {
  return { used: read((await ref(today()).get()).data()), limits: budgetLimits() };
}

export interface Reservation {
  /** 結算。usage 為 null 代表沒有產生費用（例如 Gemini 直接回錯誤），全部退回；重複呼叫無效 */
  settle: (usage: AiUsage | null) => Promise<void>;
}

/** 預留額度；全站額度不足時回傳 null */
export async function reserve(kind: AiKind): Promise<Reservation | null> {
  const caps = tokenCaps(kind);
  const limits = budgetLimits();
  const day = today();
  const next = await db.runTransaction(async (tx) => {
    const u = read((await tx.get(ref(day))).data());
    const n = { requests: u.requests + 1, inputTokens: u.inputTokens + caps.input, outputTokens: u.outputTokens + caps.output };
    if (n.requests > limits.requests || n.inputTokens > limits.inputTokens || n.outputTokens > limits.outputTokens) return null;
    tx.set(ref(day), { ...n, day, updatedAt: FieldValue.serverTimestamp(), expireAt: retentionDate(config.usageRetentionDays) }, { merge: true });
    return n;
  });
  if (!next) {
    notify(`ai-budget-full-${day}`, "🚫 今天的全站 AI 額度已用完，AI 功能會暫停到明天 0 點（台灣時間）。");
    return null;
  }
  let settled = false;
  return {
    async settle(usage) {
      if (settled) return;
      settled = true;
      const inputTokens = usage?.inputTokens ?? 0;
      const outputTokens = usage ? usage.outputTokens + usage.thinkingTokens : 0; // 思考 token 以輸出計價
      await ref(day).update({
        requests: FieldValue.increment(usage ? 0 : -1),
        inputTokens: FieldValue.increment(inputTokens - caps.input),
        outputTokens: FieldValue.increment(outputTokens - caps.output),
      });
      const ratio = Math.max(
        next.requests / limits.requests,
        (next.inputTokens - caps.input + inputTokens) / limits.inputTokens,
        (next.outputTokens - caps.output + outputTokens) / limits.outputTokens,
      );
      if (ratio >= 0.8) notify(`ai-budget-80-${day}`, `⚠️ 今天的全站 AI 額度已用掉 ${Math.round(ratio * 100)}%。`);
    },
  };
}
