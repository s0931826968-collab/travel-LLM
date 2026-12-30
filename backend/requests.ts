/** 公開 API 的請求格式（app.ts 驗證與 OpenAPI 規格共用） */
import { z } from "zod";
import { PlanSchema } from "./plan.js";
import { StateSchema, TripSchema } from "./users.js";

const Lat = z.number().min(-90).max(90);
const Lng = z.number().min(-180).max(180);
const Language = z.enum(["zh-TW", "en"]).optional();

export const PlanRequestSchema = z.object({
  language: Language,
  request: z.string().max(1000).default(""),
  days: z.number().int().min(1).max(30).optional(),
  travelers: z.number().int().min(1).max(50).optional(),
  budget: z.number().int().min(0).max(10_000_000).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  currentPlan: PlanSchema.optional(),
  instruction: z.string().max(500).optional(),
  /** 只重新產生第幾天（從 1 開始）；需要 currentPlan 與 instruction，其他天原樣保留 */
  regenerateDay: z.number().int().min(1).max(60).optional(),
});

/** 對話由前端自己保存並隨請求送出；總長超過單次輸入上限時，伺服器會捨棄較舊的對話 */
export const ChatRequest = z.object({
  language: Language,
  message: z.string().min(1).max(2000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
    .max(40)
    .default([]),
  /** 使用者目前的行程：給 AI 參考，但不混進檢索，避免干擾找到的景點 */
  trip: z.object({ destination: z.string().max(200), outline: z.string().max(3000) }).optional(),
});

export const GeocodeRequest = z.object({
  query: z.string().min(1).max(120),
  near: z.object({ lat: Lat, lng: Lng }).optional(),
});
export const ReverseRequest = z.object({ lat: Lat, lng: Lng });
export const ImportRequest = z.object({ state: StateSchema, trips: z.array(TripSchema).max(200) });

/** 分享的行程：只有這些欄位會存到伺服器，其他欄位（預算、清單、對話）一律捨棄 */
export const ShareRequest = z
  .object({
    name: z.string().min(1).max(80),
    startDate: z.string().max(10).nullable().default(null),
    travelers: z.number().int().min(1).max(50).default(2),
    plan: PlanSchema,
  })
  // Firestore 單一文件上限 1 MB，中文一個字佔 3 bytes
  .refine((t) => JSON.stringify(t).length < 300_000, "行程內容太長");
export type SharedTrip = z.infer<typeof ShareRequest>;

export const PhotoRequest = z.object({
  names: z.array(z.string().trim().min(2).max(80).regex(/^[^|#:<>{}\[\]\n\r]+$/)).min(1).max(12),
});
