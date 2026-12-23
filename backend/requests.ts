/** 公開 API 的請求格式（app.ts 驗證與 OpenAPI 規格共用） */
import { z } from "zod";
import { PlanSchema } from "./plan.js";
import { StateSchema, TripSchema } from "./users.js";

const Lat = z.number().min(-90).max(90);
const Lng = z.number().min(-180).max(180);

export const PlanRequestSchema = z.object({
  request: z.string().max(1000).default(""),
  days: z.number().int().min(1).max(30).optional(),
  travelers: z.number().int().min(1).max(50).optional(),
  budget: z.number().int().min(0).max(10_000_000).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  currentPlan: PlanSchema.optional(),
  instruction: z.string().max(500).optional(),
});

/** 對話由前端自己保存並隨請求送出；總長超過單次輸入上限時，伺服器會捨棄較舊的對話 */
export const ChatRequest = z.object({
  message: z.string().min(1).max(2000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
    .max(40)
    .default([]),
});

export const GeocodeRequest = z.object({
  query: z.string().min(1).max(120),
  near: z.object({ lat: Lat, lng: Lng }).optional(),
});
export const ReverseRequest = z.object({ lat: Lat, lng: Lng });
export const ImportRequest = z.object({ state: StateSchema, trips: z.array(TripSchema).max(200) });

export const PhotoRequest = z.object({
  names: z.array(z.string().trim().min(2).max(80).regex(/^[^|#:<>{}\[\]\n\r]+$/)).min(1).max(12),
});
