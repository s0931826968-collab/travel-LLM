/** 整合測試與模擬伺服器的環境（要在其他模組之前載入）。只允許連模擬器，避免誤寫正式資料庫。 */
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("需要 Firebase 模擬器：請用 npm run test:integration，或先執行 npm run emulators");
}
export const OWNER_EMAIL = "owner@example.com";
Object.assign(process.env, {
  AI_MOCK: "1",
  FIREBASE_PROJECT_ID: "demo-travel", // demo- 開頭的專案，Firebase 工具保證不會連到真實服務
  GCLOUD_PROJECT: "demo-travel",
  GOOGLE_APPLICATION_CREDENTIALS: "",
  GEMINI_API_KEY: "mock",
  ALERT_WEBHOOK_URL: "",
  PAGES_DEPLOY_HOOK_URL: "",
  ADMIN_EMAILS: OWNER_EMAIL,
  AI_RATE_PER_MIN: process.env.AI_RATE_PER_MIN || "100000",
  LOG_LEVEL: process.env.TEST_LOG_LEVEL || "error",
  LOG_DIR: "logs/mock",
  CORS_ORIGINS: "https://travel.example.com",
});
