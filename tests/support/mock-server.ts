/**
 * 模擬伺服器：Firestore／Auth 模擬器＋假 Gemini，資料來自 data/destinations.json。
 * 不需要任何金鑰，也不會產生費用。給前端開發與 k6 壓力測試使用。
 * 用法：npm run emulators（一個終端機）→ npm run dev:mock（另一個終端機）
 */
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";
await import("./env.js"); // 要在其他模組之前載入
process.env.CORS_ORIGINS = "http://localhost:5173";
const { loadSeedData } = await import("../../backend/seedData.js");
const { upsertDestination } = await import("../../backend/rag.js");
const items = await loadSeedData();
await Promise.all(items.map(({ id, dest, lookup }) => upsertDestination(dest, id, lookup)));
// 壓力測試用：訪客不限次數
const { DEFAULT_POLICIES, savePolicies } = await import("../../backend/access.js");
await savePolicies({ ...DEFAULT_POLICIES, guest: { ...DEFAULT_POLICIES.guest, aiPerDay: null } }, "mock-server");
await import("../../backend/server.js");
console.log(`模擬伺服器已啟動，${items.length} 個景點：http://localhost:${process.env.PORT ?? 3000}`);
export {};
