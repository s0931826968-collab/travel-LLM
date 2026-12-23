import "dotenv/config";

/** 讀取數字環境變數；沒設定、空白或不是數字時用預設值（避免空字串變成 0） */
function num(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
const list = (name: string) => (process.env[name] ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const isProduction = Boolean(process.env.RENDER) || process.env.NODE_ENV === "production";
const corsOrigins = list("CORS_ORIGINS").map((s) => s.replace(/\/+$/, ""));
if (!isProduction && process.env.npm_lifecycle_event === "dev:backend" && !corsOrigins.length) {
  corsOrigins.push("http://localhost:5173");
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  /** Gemini Embedding 模型（舊的 EMBEDDING_MODEL 是本機模型名稱，已不使用） */
  embeddingModel: process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001",
  embeddingTimeoutMs: Number(process.env.EMBEDDING_TIMEOUT_MS ?? 10_000),
  embeddingRetries: Number(process.env.EMBEDDING_RETRIES ?? 2),
  /** AI 同時處理的請求數與排隊上限（免費方案 0.1 CPU、512 MB，避免同時太多請求） */
  aiMaxConcurrency: Number(process.env.AI_MAX_CONCURRENCY ?? 3),
  aiMaxQueue: Number(process.env.AI_MAX_QUEUE ?? 10),
  aiQueueWaitMs: Number(process.env.AI_QUEUE_WAIT_MS ?? 20_000),
  /** 每個 IP 每分鐘最多幾次 AI 請求 */
  aiRatePerMin: num("AI_RATE_PER_MIN", 20),
  /** 全站每日 AI 上限（所有使用者合計，含 VIP 與管理員）。設為 0 等於關閉 AI。見 backend/aiBudget.ts */
  aiDailyRequests: num("AI_DAILY_REQUESTS", 500),
  aiDailyInputTokens: num("AI_DAILY_INPUT_TOKENS", 3_000_000),
  aiDailyOutputTokens: num("AI_DAILY_OUTPUT_TOKENS", 1_000_000),
  /** 單次請求上限（輸出包含思考 token） */
  aiMaxInputTokensChat: num("AI_MAX_INPUT_TOKENS_CHAT", 12_000),
  aiMaxOutputTokensChat: num("AI_MAX_OUTPUT_TOKENS_CHAT", 4_096),
  aiMaxInputTokensPlan: num("AI_MAX_INPUT_TOKENS_PLAN", 40_000),
  aiMaxOutputTokensPlan: num("AI_MAX_OUTPUT_TOKENS_PLAN", 24_576),
  /** 資料保留天數（backend/retention.ts 每天刪除過期資料） */
  usageRetentionDays: num("USAGE_RETENTION_DAYS", 30),
  auditRetentionDays: num("AUDIT_RETENTION_DAYS", 365),
  /** 分享連結的有效天數（從最後一次分享起算） */
  shareRetentionDays: num("SHARE_RETENTION_DAYS", 365),
  /** 除錯用：設為 1 時 log 才會記錄使用者輸入的內容（預設只記錄長度） */
  logUserContent: /^(1|true)$/i.test(process.env.LOG_USER_CONTENT ?? ""),
  /** 前後端分離時，允許呼叫 API 的前端網址（逗號分隔，例如 https://travel.pages.dev） */
  corsOrigins,
  /** 後台修改景點後觸發 Cloudflare Pages 重新建置（等同密鑰） */
  pagesDeployHookUrl: process.env.PAGES_DEPLOY_HOOK_URL ?? "",
  /** 告警用的 Discord／Slack Webhook（等同密鑰） */
  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL ?? "",
  isProduction,
  /** 記憶體超過這個值時暫停接受新的 AI 請求（MB），保護伺服器不被強制重啟 */
  memoryRejectMB: Number(process.env.MEMORY_REJECT_MB ?? 450),
  // 思考程度：MINIMAL / LOW / MEDIUM / HIGH，越高越慢但推理越深
  geminiThinkingLevel: (process.env.GEMINI_THINKING_LEVEL ?? "LOW").toUpperCase(),
  /** 行程規劃的思考程度；沒設定就用模型預設（gemini-3.5-flash-lite 是 MINIMAL，最快） */
  geminiPlanThinkingLevel: (process.env.GEMINI_PLAN_THINKING_LEVEL ?? "").trim().toUpperCase(),
  ragTopK: Number(process.env.RAG_TOP_K ?? 4),
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID,
  logLevel: process.env.LOG_LEVEL ?? "info",
  logDir: process.env.LOG_DIR ?? "./logs",
  /** 管理後台的管理員 Gmail（逗號分隔）；必須是 Google 已驗證的 Email */
  adminEmails: (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  /** 訪客每日次數以「IP＋鹽」雜湊計算，不保存原始 IP；建議設定 USAGE_SALT 為隨機字串 */
  usageSalt: process.env.USAGE_SALT ?? `travel-usage-${process.env.FIREBASE_PROJECT_ID ?? "local"}`,
  /** Firebase 網頁設定（Google 登入用）。這些值本來就會出現在瀏覽器中，不是密鑰；資料存取一律經過後端驗證 */
  firebaseWeb: process.env.FIREBASE_WEB_API_KEY
    ? {
        apiKey: process.env.FIREBASE_WEB_API_KEY,
        authDomain: process.env.FIREBASE_AUTH_DOMAIN ?? `${process.env.FIREBASE_PROJECT_ID}.firebaseapp.com`,
        projectId: process.env.FIREBASE_PROJECT_ID,
        appId: process.env.FIREBASE_APP_ID,
      }
    : null,
  /**
   * 部署在反向代理後面（Render 等平台）時要設定，才拿得到使用者真正的 IP（訪客次數、限流用）。
   * 值同 Express 的 trust proxy：數字＝信任幾層代理，或 true／false。本機不用設定。
   */
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  /** 緊急維護模式：設為 1／true 時，除了健康檢查以外全部回傳「維護中」 */
  maintenance: /^(1|true|on|yes)$/i.test(process.env.MAINTENANCE_MODE ?? ""),
  maintenanceMessage: process.env.MAINTENANCE_MESSAGE ?? "",
  /** 目前部署的版本（Render 會自動提供 RENDER_GIT_COMMIT；本機為 null） */
  commit: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT ?? null,
} as const;

function parseTrustProxy(v?: string): boolean | number | string {
  if (!v) return false;
  if (/^\d+$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true";
  return v; // 例如 "loopback" 或 IP 範圍
}

/**
 * 呼叫維基與 OpenStreetMap 時的識別字串，要包含聯絡網址：
 * 維基對沒有聯絡方式的程式每個 IP 每分鐘只給 10 次（有的是 200 次），而 Render 的 IP 是很多人共用的。
 * https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
 */
export const USER_AGENT = "TravelLLM/1.0 (https://github.com/s0931826968-collab/travel-LLM)";

// Firestore collection names
export const COLLECTIONS = {
  destinations: "destinations",
  /** 舊版的問答紀錄；現在不再寫入，用 npm run purge:chats 清除 */
  chats: "chats",
  users: "users",
  geocache: "geocache",
  /** 管理後台刪除的景點（可還原） */
  destinationsTrash: "destinationsTrash",
  /** 網站設定（例如會員等級權限 settings/tiers） */
  settings: "settings",
  /** 每日 AI 使用次數（{日期}_{會員或訪客雜湊}） */
  usage: "usage",
  /** 管理操作稽核紀錄 */
  auditLogs: "auditLogs",
  /** 分享出去的行程（短網址） */
  shares: "shares",
} as const;
