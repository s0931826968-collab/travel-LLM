import "dotenv/config";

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
  /** 記憶體超過這個值時暫停接受新的 AI 請求（MB），保護伺服器不被強制重啟 */
  memoryRejectMB: Number(process.env.MEMORY_REJECT_MB ?? 450),
  // 思考程度：MINIMAL / LOW / MEDIUM / HIGH，越高越慢但推理越深
  geminiThinkingLevel: (process.env.GEMINI_THINKING_LEVEL ?? "LOW").toUpperCase(),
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

// Firestore collection names
export const COLLECTIONS = {
  destinations: "destinations",
  chats: "chats",
  users: "users",
  geocache: "geocache",
  /** 管理後台刪除的景點（可還原） */
  destinationsTrash: "destinationsTrash",
  /** 網站設定（例如會員等級權限 settings/tiers） */
  settings: "settings",
  /** 每日 AI 使用次數（{日期}_{會員或訪客雜湊}） */
  usage: "usage",
} as const;
