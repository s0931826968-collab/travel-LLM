import { TRAVEL_SCOPE, travelOnlyMessage } from "./travelGuard.js";
import { ApiError, type ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { estimateTokens, type AiUsage } from "./aiBudget.js";
import { config } from "./config.js";
import { withRetry } from "./errors.js";
import { ai } from "./genai.js";
import { childLogger } from "./logger.js";
import { DISHES, isDish } from "../shared/dishes.js";
import { toDocumentText, type PublicDestination, type RetrievedDoc } from "./rag.js";

const log = childLogger("plan");

/* ------------------------------------------------------------------ */
/* 行程資料結構                                                         */
/* ------------------------------------------------------------------ */

export const ActivitySchema = z.object({
  id: z.string().max(100).optional(),
  placeId: z.string().max(100).nullable().default(null),
  kind: z.enum(["sight", "food", "hotel", "shopping", "transport", "other"]).default("sight"),
  time: z.string().regex(/^\d{1,2}:\d{2}$/).nullable().default(null),
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(""),
  /** 餐廳的代表料理（shared/dishes.js 其中之一），用來顯示料理示意圖 */
  dish: z.string().max(40).nullable().default(null),
  durationMinutes: z.number().int().min(0).max(1440).nullable().default(null),
  /** 每人預估費用（TWD），AI 估算 */
  estimatedCost: z.number().min(0).max(1_000_000).nullable().default(null),
  transport: z.string().max(40).nullable().default(null),
  /** 前往下一站的交通時間（分鐘），AI 估算 */
  transportMinutes: z.number().int().min(0).max(1440).nullable().default(null),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  /** 座標來源；AI 不得提供座標，只能來自資料庫或地理編碼服務 */
  geoSource: z.string().max(300).nullable().default(null),
  imageUrl: z.string().max(2000).nullable().default(null),
  note: z.string().max(500).default(""),
});

export const DaySchema = z.object({
  day: z.number().int().min(1),
  title: z.string().max(60).default(""),
  activities: z.array(ActivitySchema).max(40).default([]),
});

export const PlanSchema = z.object({
  destination: z.string().min(1).max(200),
  destinationId: z.string().max(100).nullable().default(null),
  duration: z.number().int().min(1).max(30),
  travelers: z.number().int().min(1).max(50).default(1),
  startDate: z.string().max(20).nullable().default(null),
  currency: z.literal("TWD").default("TWD"),
  /** 全團預估總預算（TWD），AI 估算 */
  estimatedBudget: z.number().min(0).nullable().default(null),
  summary: z.string().max(1000).default(""),
  tips: z.array(z.string().max(200)).max(10).default([]),
  days: z.array(DaySchema).min(1).max(60),
});
export type Plan = z.infer<typeof PlanSchema>;

/** 只重新規劃一天時，AI 只輸出這一天 */
const dayResponseSchema = () => RESPONSE_SCHEMA.properties.days.items;

/** 給 Gemini 的 JSON Schema（不含座標與圖片欄位：那些不能由 AI 產生） */
const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    destination: { type: "string", description: "旅遊目的地名稱" },
    destinationId: { type: ["string", "null"], description: "若目的地是資料庫中的景點，填該景點 id，否則 null" },
    duration: { type: "integer", description: "旅遊天數" },
    travelers: { type: "integer", description: "旅遊人數" },
    estimatedBudget: { type: ["integer", "null"], description: "全團預估總花費（新台幣），不確定時 null" },
    summary: { type: "string", description: "用 2–3 句說明這份行程的重點（依系統指定的語言）" },
    tips: { type: "array", items: { type: "string" }, description: "最多 5 條實用提醒" },
    days: {
      type: "array",
      items: {
        type: "object",
        properties: {
          day: { type: "integer" },
          title: { type: "string", description: "當天主題，60 字元內" },
          activities: {
            type: "array",
            items: {
              type: "object",
              properties: {
                placeId: { type: ["string", "null"], description: "只有當這個活動就是資料庫中的某個景點時才填 id" },
                kind: { type: "string", enum: ["sight", "food", "hotel", "shopping", "transport", "other"] },
                time: { type: "string", description: "抵達時間 HH:MM" },
                name: { type: "string", description: "真實存在的地點名稱（用當地常用名稱，方便地圖查詢）" },
                description: { type: "string", description: "一句話介紹" },
                dish: { type: ["string", "null"], description: `kind 是 food 時，從這份清單選一個最符合的代表料理，沒有符合的填 null；其他類型填 null。清單：${Object.keys(DISHES).join("、")}` },
                durationMinutes: { type: "integer", description: "建議停留分鐘數" },
                estimatedCost: { type: ["integer", "null"], description: "每人預估費用（新台幣），免費填 0，不確定填 null" },
                transport: { type: ["string", "null"], description: "前往下一站的交通方式，最後一站填 null" },
                transportMinutes: { type: ["integer", "null"], description: "前往下一站約需分鐘數，不確定填 null" },
              },
              required: ["kind", "time", "name", "description", "dish", "durationMinutes", "estimatedCost", "transport", "transportMinutes", "placeId"],
            },
          },
        },
        required: ["day", "title", "activities"],
      },
    },
  },
  required: ["destination", "destinationId", "duration", "travelers", "estimatedBudget", "summary", "tips", "days"],
} as const;

const SYSTEM = `你是「旅途小幫手」的行程規劃引擎，只輸出符合 JSON Schema 的行程資料，所有文字使用繁體中文（台灣）。
${TRAVEL_SCOPE}
若需求與旅遊無關，優先於以下規則，整份行程回傳空的 days 陣列，單日重排回傳空的 activities 陣列，其餘必填欄位用空字串、空陣列、0 或 null，不得杜撰地點。
規則：
1. 優先使用 <documents> 中資料庫景點的資訊；活動名稱必須是真實存在的地點，不要虛構店名。
2. 依天數安排，每天 3–6 個活動，時間由早到晚、動線順路，包含用餐。
3. 費用與交通時間都是估算：不確定就填 null，不要捏造精確票價。
4. destinationId 與 placeId 只能填 <documents> 裡出現的 id，否則填 null。
5. 修改既有行程時，只改使用者要求的部分，其他天與活動盡量保持原樣（名稱、時間、順序）。`;

/** 重新規劃一天：和「修改行程盡量保持原樣」相反，要換成不同的安排 */
const DAY_SYSTEM = SYSTEM.replace(/\n5\. [^\n]*/, "\n5. 這次是重新規劃其中一天：景點與餐廳都要換成不同的地點，不能只改標題、時間或介紹。使用者另有要求時以使用者為準。");

export interface PlanRequest {
  language?: "zh-TW" | "en";
  request: string;
  days?: number;
  travelers?: number;
  budget?: number;
  startDate?: string;
  currentPlan?: Plan;
  instruction?: string;
  /** 只重新產生第幾天（從 1 開始） */
  regenerateDay?: number;
}

export interface PlanResult {
  refused?: boolean;
  plan: Plan | null;
  /** JSON 解析失敗時的文字回答 */
  text: string | null;
  model: string;
  ms: number;
  usage: AiUsage;
}

const TOO_LONG = "這份行程太長，超過單次產生的上限。請減少天數，或拆成兩段旅程分開規劃。";
/** 行程太大、超過單次輸入上限（在扣除使用次數之前檢查） */
export function planInputTooLarge(req: PlanRequest): boolean {
  // 6,000：系統提示、JSON Schema 與檢索資料的保留空間
  return estimateTokens(buildPrompt(req, [])) + 6_000 > config.aiMaxInputTokensPlan;
}

export function buildPrompt(req: PlanRequest, docs: RetrievedDoc[]): string {
  const docText = docs
    .map((d) => `<document id="${d.id}">\n${toDocumentText(d)}\n</document>`)
    .join("\n");
  const conditions = [
    req.days ? `天數：${req.days} 天` : "",
    req.travelers ? `人數：${req.travelers} 人` : "",
    req.budget ? `總預算：約新台幣 ${req.budget} 元` : "",
    req.startDate ? `出發日期：${req.startDate}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const target = req.regenerateDay ? req.currentPlan?.days[req.regenerateDay - 1] : undefined;
  if (req.currentPlan && req.instruction && target) {
    const names = target.activities.map((a) => a.name).join("、");
    const others = req.currentPlan.days.flatMap((d, i) => (d === target ? [] : [`Day ${i + 1}：${d.activities.map((a) => a.name).join("、")}`]));
    return `<documents>\n${docText}\n</documents>

目的地：${req.currentPlan.destination}（共 ${req.currentPlan.days.length} 天，${req.currentPlan.travelers} 人）
其他天已安排的地點（不要重複，也不要輸出）：
${others.join("\n") || "（無）"}

Day ${req.regenerateDay} 原本的地點（使用者想換掉，不要再安排）：
${names || "（無）"}

修改要求：${req.instruction}
${conditions ? `使用者條件：\n${conditions}\n` : ""}
請只輸出重新規劃後的 Day ${req.regenerateDay} 這一天。`;
  }

  if (req.currentPlan && req.instruction) {
    return `<documents>\n${docText}\n</documents>

目前的行程（JSON）：
${JSON.stringify(stripForPrompt(req.currentPlan))}

修改要求：${req.instruction}
${conditions ? `使用者條件：\n${conditions}\n` : ""}
請輸出修改後的完整行程。`;
  }
  return `<documents>\n${docText}\n</documents>

使用者需求：${req.request}
${conditions ? `使用者條件：\n${conditions}` : ""}`;
}

/** 傳給 AI 時移除座標等非 AI 欄位，減少 token */
function stripForPrompt(plan: Plan) {
  return {
    ...plan,
    days: plan.days.map((d) => ({
      ...d,
      activities: d.activities.map(({ latitude, longitude, geoSource, imageUrl, id, ...a }) => a),
    })),
  };
}

let seq = 0;
const newId = () => `a${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * 驗證並整理 AI 回傳的行程：
 *  - 結構不合法 → 回傳 null
 *  - 不存在的 placeId / destinationId → null
 *  - 座標只從資料庫景點帶入，AI 不能提供
 */
const norm = (s: string) => s.replace(/[\s・·（）()「」]/g, "").toLowerCase();
/** 活動名稱是否就是資料庫中的這個景點（與全名，或名稱中「・」「（）」分隔的其中一段完全相同） */
export function isSamePlace(activityName: string, place?: PublicDestination): boolean {
  if (!place) return false;
  const n = norm(activityName);
  const parts = [place.name, ...place.name.split(/[（）()・]/)].map(norm).filter((p) => p.length >= 2);
  return parts.some((p) => n === p);
}

export function normalizePlan(raw: unknown, known: Map<string, PublicDestination>, req: Partial<PlanRequest> = {}): Plan | null {
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) {
    log.warn({ issues: parsed.error.issues.slice(0, 5) }, "Plan JSON failed validation");
    return null;
  }
  const plan = parsed.data;
  if (plan.destinationId && !known.has(plan.destinationId)) plan.destinationId = null;
  plan.days = plan.days
    .sort((a, b) => a.day - b.day)
    .map((d, i) => ({ ...d, day: i + 1 }));
  plan.duration = plan.days.length;
  if (req.startDate) plan.startDate = req.startDate;
  for (const day of plan.days) {
    for (const a of day.activities) {
      a.id = a.id || newId();
      a.latitude = null;
      a.longitude = null;
      a.geoSource = null;
      a.imageUrl = null;
      if (a.kind !== "food" || !isDish(a.dish)) a.dish = null;
      if (a.placeId && !known.has(a.placeId)) a.placeId = null;
      // 只有活動就是該景點本身時才套用資料庫座標與照片；
      // 例如「聖誕老人村」掛在「羅瓦涅米」底下時，不能用城市中心的座標代替，改由前端定位
      const place = a.placeId && isSamePlace(a.name, known.get(a.placeId)) ? known.get(a.placeId) : undefined;
      if (place?.location) {
        a.latitude = place.location.lat;
        a.longitude = place.location.lng;
        a.geoSource = `資料庫：${place.location.source}`;
      }
      if (place?.image) a.imageUrl = place.image.url;
    }
  }
  return plan;
}

/** 把 AI 重新產生的一天放回原行程；其他天與行程資訊完全不變 */
export function replaceDay(raw: unknown, current: Plan, day: number, known: Map<string, PublicDestination>): Plan | null {
  const one = normalizePlan({ ...current, days: [{ ...(raw as object), day: 1 }] }, known);
  if (!one?.days[0].activities.length) return null;
  return { ...current, days: current.days.map((d, i) => (i === day - 1 ? { ...one.days[0], day } : d)) };
}

/** 把舊行程中已經查到的座標，帶回 AI 修改後同名的活動 */
export function carryOverGeo(next: Plan, prev?: Plan): Plan {
  if (!prev) return next;
  const byName = new Map<string, z.infer<typeof ActivitySchema>>();
  for (const d of prev.days) for (const a of d.activities) byName.set(a.name, a);
  for (const d of next.days)
    for (const a of d.activities) {
      const old = byName.get(a.name);
      if (!old) continue;
      if (a.latitude == null && old.latitude != null) {
        a.latitude = old.latitude;
        a.longitude = old.longitude;
        a.geoSource = old.geoSource;
      }
      if (old.note && !a.note) a.note = old.note;
    }
  return next;
}

export async function generatePlan(
  req: PlanRequest,
  docs: RetrievedDoc[],
  known: Map<string, PublicDestination>,
  signal?: AbortSignal,
  onUsage?: (usage: AiUsage) => void,
): Promise<PlanResult> {
  const start = Date.now();
  const prompt = buildPrompt(req, docs);
  const baseSystem = req.regenerateDay ? DAY_SYSTEM : SYSTEM;
  const systemInstruction = req.language === "en"
    ? baseSystem.replace("所有文字使用繁體中文（台灣）。", "Use English for itinerary summaries, day titles, descriptions, tips and transport. Preserve canonical database destination and place names when needed for exact matching and map lookup.")
    : baseSystem;
  // 不是串流，逾時的話不知道實際用量，先以上限計；正常完成後改成實際值
  onUsage?.({ inputTokens: estimateTokens(prompt), outputTokens: config.aiMaxOutputTokensPlan, thinkingTokens: 0 });
  const call = () =>
    ai.models.generateContent({
      model: config.geminiModel,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        systemInstruction,
        maxOutputTokens: config.aiMaxOutputTokensPlan,
        responseMimeType: "application/json",
        responseJsonSchema: req.regenerateDay ? dayResponseSchema() : RESPONSE_SCHEMA,
        ...(config.geminiPlanThinkingLevel ? { thinkingConfig: { thinkingLevel: config.geminiPlanThinkingLevel as ThinkingLevel } } : {}),
        abortSignal: signal,
      },
    });
  // 額度暫時用完或伺服器忙碌時，退避後重試（最多 2 次），仍失敗才回報給使用者
  const response = await withRetry(call, {
    signal,
    onRetry: (err, attempt, waitMs) => log.warn({ err: (err as Error).message, attempt, waitMs }, "Gemini busy, retrying plan"),
  });
  const text = response.text ?? "";
  const meta = response.usageMetadata;
  const usage: AiUsage = {
    inputTokens: meta?.promptTokenCount ?? estimateTokens(prompt),
    outputTokens: meta?.candidatesTokenCount ?? estimateTokens(text),
    thinkingTokens: meta?.thoughtsTokenCount ?? 0,
  };
  onUsage?.(usage);
  // 達到單次輸出上限時 JSON 會被截斷，直接告訴使用者原因，不要顯示半截 JSON
  if (response.candidates?.[0]?.finishReason === "MAX_TOKENS") {
    log.warn({ usage }, "Plan hit the output token limit");
    return { plan: null, text: req.language === "en" ? "This itinerary exceeds the response limit. Reduce the number of days or split the trip into two parts." : TOO_LONG, model: response.modelVersion ?? config.geminiModel, ms: Date.now() - start, usage };
  }
  let plan: Plan | null = null;
  try {
    const raw = JSON.parse(text);
    const entries = req.regenerateDay ? raw?.activities : raw?.days;
    if (Array.isArray(entries) && !entries.length) {
      return { plan: null, text: travelOnlyMessage(req.language), model: response.modelVersion ?? config.geminiModel, ms: Date.now() - start, usage, refused: true };
    }
    plan = req.regenerateDay && req.currentPlan ? replaceDay(raw, req.currentPlan, req.regenerateDay, known) : normalizePlan(raw, known, req);
  } catch (err) {
    log.warn({ err: (err as Error).name, chars: text.length, ...(config.logUserContent ? { preview: text.slice(0, 200) } : {}) }, "Plan JSON parse failed");
  }
  if (plan) plan = carryOverGeo(plan, req.currentPlan);
  const result = { plan, text: plan ? null : text, model: response.modelVersion ?? config.geminiModel, ms: Date.now() - start, usage };
  log.info(
    { ms: result.ms, ok: Boolean(plan), days: plan?.days.length, usage, edit: Boolean(req.currentPlan), day: req.regenerateDay },
    "Plan generated",
  );
  return result;
}

export { ApiError };
