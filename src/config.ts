import "dotenv/config";

export const config = {
  port: Number(process.env.PORT ?? 3000),
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  embeddingModel:
    process.env.EMBEDDING_MODEL ?? "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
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
} as const;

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
