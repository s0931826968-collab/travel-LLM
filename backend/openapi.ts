/**
 * OpenAPI 3.1 規格：請求格式直接由 Zod 結構產生，和實際驗證規則永遠一致。
 * 線上：/api/openapi.json；匯出檔案：npm run openapi（寫到 docs/openapi.json）。
 * tests/openapi.test.ts 會檢查每個路由都有寫進來。
 */
import { z } from "zod";
import { CreateBody, FeaturedBody, ImportBody, LookupBody, AutoLookupBody, SaveBody } from "./admin.js";
import { DeleteBody, UpdateBody } from "./adminUsers.js";
import { PoliciesSchema } from "./access.js";
import { DestinationSchema } from "../shared/destinationSchema.js";
import { ChatRequest, PhotoRequest, GeocodeRequest, ImportRequest, PlanRequestSchema, ReverseRequest, ShareRequest } from "./requests.js";
import { ProfileSchema, StateSchema, TripSchema } from "./users.js";

type Auth = "public" | "optional" | "user" | "admin" | "owner";
interface Op {
  method: "get" | "post" | "put" | "delete";
  path: string;
  summary: string;
  auth: Auth;
  body?: z.ZodType;
  /** 200／201 以外的回應 */
  errors?: number[];
  ok?: { status?: number; type?: string; schema?: z.ZodType; description?: string };
}

const AI_ERRORS = [400, 403, 413, 429, 503];
const PublicDestinationSchema = DestinationSchema.extend({ id: z.string() });

export const OPERATIONS: Op[] = [
  { method: "get", path: "/api/health", summary: "健康檢查與目前部署的版本", auth: "public" },
  { method: "get", path: "/api/ready", summary: "健康檢查（包含資料庫），給外部監控用", auth: "public", errors: [503] },
  { method: "get", path: "/api/openapi.json", summary: "這份 API 規格", auth: "public" },
  { method: "get", path: "/api/config", summary: "前端需要的 Firebase 網頁設定（不含密鑰）", auth: "public" },
  { method: "get", path: "/api/destinations", summary: "所有景點（可快取）", auth: "public", ok: { schema: z.array(PublicDestinationSchema) } },
  { method: "get", path: "/api/destinations/{id}", summary: "單一景點", auth: "public", errors: [404], ok: { schema: PublicDestinationSchema } },
  { method: "get", path: "/api/access", summary: "目前的等級、可用功能與今日 AI 次數", auth: "optional" },
  { method: "post", path: "/api/plan", summary: "產生或修改行程（消耗 1 次 AI 次數）", auth: "optional", body: PlanRequestSchema, errors: [...AI_ERRORS, 502] },
  { method: "post", path: "/api/chat", summary: "旅遊問答（消耗 1 次 AI 次數）；伺服器不保存問答內容", auth: "optional", body: ChatRequest, errors: AI_ERRORS, ok: { type: "text/event-stream", description: "SSE 事件依序為 sources → delta（多次）→ done；失敗時送 error" } },
  { method: "post", path: "/api/place-photos", summary: "批次查詢地點實景縮圖與授權", auth: "public", body: PhotoRequest, errors: [400, 429, 502] },
  { method: "post", path: "/api/geocode", summary: "地點名稱 → 座標", auth: "public", body: GeocodeRequest, errors: [400, 429, 502] },
  { method: "post", path: "/api/reverse-geocode", summary: "座標 → 地名", auth: "public", body: ReverseRequest, errors: [400, 429, 502] },
  { method: "post", path: "/api/shares", summary: "建立分享行程的短網址；同一個人分享同樣的內容會得到同一個代碼", auth: "optional", body: ShareRequest, errors: [400, 403, 429], ok: { status: 201, schema: z.object({ id: z.string() }) } },
  { method: "get", path: "/api/shares/{id}", summary: "讀取分享的行程", auth: "public", errors: [404, 429], ok: { schema: ShareRequest } },
  { method: "get", path: "/api/me", summary: "會員的所有資料", auth: "user" },
  { method: "delete", path: "/api/me", summary: "刪除雲端資料，保留帳號", auth: "user" },
  { method: "post", path: "/api/me/import", summary: "第一次登入時合併瀏覽器中的資料", auth: "user", body: ImportRequest, errors: [400] },
  { method: "put", path: "/api/me/state", summary: "更新收藏、清單、偏好等（可只傳部分欄位）", auth: "user", body: StateSchema.partial(), errors: [400] },
  { method: "put", path: "/api/me/trips/{id}", summary: "儲存一個行程（包含規劃對話）", auth: "user", body: TripSchema, errors: [400] },
  { method: "delete", path: "/api/me/trips/{id}", summary: "刪除一個行程（包含規劃對話）", auth: "user" },
  { method: "put", path: "/api/me/profile", summary: "修改暱稱", auth: "user", body: ProfileSchema, errors: [400] },
  { method: "delete", path: "/api/me/account", summary: "刪除帳號、所有雲端資料與使用紀錄", auth: "user" },
  { method: "get", path: "/api/admin/destinations", summary: "景點列表（含查詢設定）", auth: "admin" },
  { method: "post", path: "/api/admin/destinations", summary: "新增景點", auth: "admin", body: CreateBody, errors: [400, 409], ok: { status: 201 } },
  { method: "put", path: "/api/admin/destinations/{id}", summary: "修改景點", auth: "admin", body: SaveBody, errors: [400, 404] },
  { method: "delete", path: "/api/admin/destinations/{id}", summary: "把景點移到回收桶", auth: "admin", errors: [400, 404] },
  { method: "get", path: "/api/admin/trash", summary: "回收桶", auth: "admin" },
  { method: "post", path: "/api/admin/trash/{id}/restore", summary: "還原景點", auth: "admin", errors: [400, 404, 409] },
  { method: "put", path: "/api/admin/featured", summary: "設定首頁精選與順序", auth: "admin", body: FeaturedBody, errors: [400, 404] },
  { method: "post", path: "/api/admin/lookup", summary: "查詢座標與照片（預覽）", auth: "admin", body: LookupBody, errors: [400] },
  { method: "post", path: "/api/admin/lookup/auto", summary: "依名稱自動查詢座標與照片（預覽）", auth: "admin", body: AutoLookupBody, errors: [400] },
  { method: "post", path: "/api/admin/import/preview", summary: "一鍵匯入：找出新景點的草稿", auth: "admin", body: ImportBody, errors: [400] },
  { method: "get", path: "/api/admin/system", summary: "系統狀態、AI 額度與監控指標", auth: "admin" },
  { method: "get", path: "/api/admin/audit", summary: "管理操作稽核紀錄（?limit=1–200）", auth: "owner" },
  { method: "get", path: "/api/admin/users", summary: "帳號列表", auth: "admin" },
  { method: "put", path: "/api/admin/users/{uid}", summary: "修改等級、停用（isAdmin 只有系統管理員可以改）", auth: "admin", body: UpdateBody, errors: [400, 404] },
  { method: "delete", path: "/api/admin/users/{uid}", summary: "刪除帳號", auth: "owner", body: DeleteBody, errors: [400, 404] },
  { method: "get", path: "/api/admin/tiers", summary: "各等級的權限設定", auth: "admin" },
  { method: "put", path: "/api/admin/tiers", summary: "修改各等級的權限設定", auth: "owner", body: PoliciesSchema, errors: [400] },
];

const DESCRIPTIONS: Record<number, string> = {
  400: "資料格式錯誤", 401: "未登入或登入已過期", 403: "沒有權限，或功能已關閉", 404: "找不到", 409: "代碼重複", 413: "內容太長",
  429: "超過每分鐘、個人每日（code: quota）或全站每日（code: global_quota）上限", 502: "外部服務（Gemini、地圖）暫時無法使用", 503: "忙碌、維護中或資料庫無法連線",
};
const AUTH_NOTE: Record<Auth, string> = { public: "", optional: "可不登入（當作訪客）。", user: "需要登入。", admin: "需要管理員。", owner: "需要系統管理員（ADMIN_EMAILS）。" };
const schemaOf = (s: z.ZodType, io: "input" | "output") => {
  const { $schema: _s, ...rest } = z.toJSONSchema(s, { io, unrepresentable: "any" }) as Record<string, unknown>;
  return rest;
};

let cached: Record<string, unknown> | null = null;
export function openApiDocument() {
  if (cached) return cached;
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPERATIONS) {
    const errors = new Set(op.errors ?? []);
    if (op.auth !== "public") errors.add(401);
    if (["user", "admin", "owner"].includes(op.auth)) errors.add(403).add(429);
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    (paths[op.path] ??= {})[op.method] = {
      summary: op.summary,
      ...(AUTH_NOTE[op.auth] ? { description: AUTH_NOTE[op.auth] } : {}),
      tags: [op.path.startsWith("/api/admin") ? "管理後台" : op.path.startsWith("/api/me") ? "會員" : "公開"],
      security: op.auth === "public" ? [] : op.auth === "optional" ? [{}, { firebase: [] }] : [{ firebase: [] }],
      ...(params.length ? { parameters: params } : {}),
      ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(op.body, "input") } } } } : {}),
      responses: {
        [op.ok?.status ?? 200]: {
          description: op.ok?.description ?? "成功",
          content: { [op.ok?.type ?? "application/json"]: { schema: op.ok?.schema ? schemaOf(op.ok.schema, "output") : op.ok?.type ? { type: "string" } : {} } },
        },
        ...Object.fromEntries([...errors].sort().map((s) => [s, { description: DESCRIPTIONS[s], content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }])),
      },
    };
  }
  return (cached = {
    openapi: "3.1.0",
    info: { title: "旅途小幫手 API", version: "1.0.0", description: "登入用 Firebase ID Token：Authorization: Bearer <token>。維護模式時除了 /api/health 都回 503。" },
    paths,
    components: {
      securitySchemes: { firebase: { type: "http", scheme: "bearer", bearerFormat: "Firebase ID Token" } },
      schemas: { Error: { type: "object", required: ["error"], properties: { error: { type: "string", description: "給使用者看的中文訊息" }, code: { type: "string" }, issues: { type: "array", items: {} } } } },
    },
  });
}
