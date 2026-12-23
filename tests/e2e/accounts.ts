// 帳號管理與會員等級端對端測試（不會呼叫 Gemini，不產生 AI 費用）
// 建立臨時管理員與一般會員，驗證：等級權限、功能開關、每日次數、指派管理員、停用、刪除、保護規則，
// 結束後刪除測試帳號與使用紀錄，並把等級權限設定還原成測試前的狀態。
// 需要：伺服器已啟動，且伺服器的 ADMIN_EMAILS 包含 E2E_ADMIN_EMAIL（預設 e2e-admin@example.com）。
// 用法：npm run test:accounts
import { readFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { chromium } from "playwright-core";
import { db } from "../../backend/firebase.js";

const API = (process.env.API_BASE || "http://localhost:3000").replace(/\/+$/, "") + "/";
const BASE = process.env.BASE_URL ?? "http://localhost:5173/";
const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "e2e-admin@example.com";
const stamp = Date.now();
const ADMIN_UID = `e2e-admin-${stamp}`;
const USER_UID = `e2e-user-${stamp}`;
const USER_EMAIL = `e2e-user-${stamp}@example.com`;
const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "./serviceAccountKey.json";
const signerApp = initializeApp({ credential: cert(JSON.parse(readFileSync(keyFile, "utf8"))) }, "e2e-accounts-signer");
const auth = getAdminAuth(signerApp);
const results: boolean[] = [];
const ok = (cond: unknown, msg: string) => { results.push(Boolean(cond)); console.log(cond ? "PASS" : "FAIL", msg); };
const tiersRef = db.collection("settings").doc("tiers");
const originalTiers = await tiersRef.get();

/** 用 REST 交換自訂 token → ID token（不經過瀏覽器） */
const webKey = (await (await fetch(API + "api/config")).json()).firebase.apiKey as string;
async function idTokenFor(uid: string) {
  const custom = await auth.createCustomToken(uid);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${webKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }) });
  return (await r.json()).idToken as string;
}
async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API + path.replace(/^\//, ""), { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data: any = null;
  try { data = await res.json(); } catch { /* SSE 等非 JSON */ }
  return { status: res.status, data };
}

await auth.createUser({ uid: ADMIN_UID, email: ADMIN_EMAIL, emailVerified: true, displayName: "測試管理員" });
await auth.createUser({ uid: USER_UID, email: USER_EMAIL, emailVerified: true, displayName: "測試會員" });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const errors: string[] = [];

try {
  const admin = await idTokenFor(ADMIN_UID);
  let user = await idTokenFor(USER_UID);
  await call("GET", "/api/me", user); // 建立會員文件

  // 1. 等級與預設權限
  const guestAccess = await call("GET", "/api/access");
  ok(guestAccess.data?.tier === "guest", `沒登入 → 訪客（${guestAccess.data?.tierLabel}）`);
  const userAccess = await call("GET", "/api/access", user);
  ok(userAccess.data?.tier === "normal", "登入後預設為一般會員");
  ok((await call("GET", "/api/admin/users", user)).status === 403, "一般會員不能呼叫帳號管理 API");

  // 2. 等級權限：關掉訪客的行程規劃、一般會員每日 0 次 → 不會呼叫 AI 就被擋下
  const tiers = (await call("GET", "/api/admin/tiers", admin)).data;
  ok(tiers?.guest && tiers?.normal && tiers?.vip, "管理員可讀取等級權限");
  const testTiers = structuredClone(tiers);
  testTiers.guest.features.plan = false;
  testTiers.normal.aiPerDay = 0;
  testTiers.vip.features.pdf = false;
  ok((await call("PUT", "/api/admin/tiers", admin, testTiers)).status === 200, "儲存等級權限");
  ok((await call("PUT", "/api/admin/tiers", admin, { guest: { aiPerDay: -1 } })).status === 400, "格式錯誤的等級設定被拒絕");
  await new Promise((r) => setTimeout(r, 31_000)); // 等設定快取（30 秒）過期
  const guestPlan = await call("POST", "/api/plan", undefined, { request: "測試" });
  ok(guestPlan.status === 403 && guestPlan.data?.code === "feature_disabled", `訪客的行程規劃被關閉 → 403（${guestPlan.data?.error}）`);
  const userChat = await call("POST", "/api/chat", user, { message: "測試" });
  ok(userChat.status === 429 && userChat.data?.code === "quota", `一般會員每日 0 次 → 429（${userChat.data?.error}）`);

  // 3. 升級 VIP
  ok((await call("PUT", `/api/admin/users/${USER_UID}`, admin, { tier: "vip" })).status === 200, "把會員升級為 VIP");
  const vipAccess = (await call("GET", "/api/access", user)).data;
  ok(vipAccess?.tier === "vip" && vipAccess.policy.features.pdf === false, "VIP 等級與權限即時生效");

  // 4. 列表內容
  const list = (await call("GET", "/api/admin/users", admin)).data as any[];
  const row = list?.find((u) => u.uid === USER_UID);
  ok(row && row.tier === "vip" && row.email === USER_EMAIL && typeof row.trips === "number", "帳號列表含等級、Email、使用狀況");
  ok(list?.find((u) => u.uid === ADMIN_UID)?.adminSource === "env", "ADMIN_EMAILS 的管理員標示為系統管理員");

  // 5. 指派管理員
  ok((await call("PUT", `/api/admin/users/${USER_UID}`, admin, { isAdmin: true })).status === 200, "在後台把會員設為管理員");
  ok((await call("GET", "/api/admin/users", user)).status === 200, "被指派的管理員可以使用後台 API");
  ok((await call("GET", "/api/me", user)).data?.account?.isAdmin === true, "/api/me 回報為管理員");
  ok((await call("PUT", `/api/admin/users/${USER_UID}`, admin, { disabled: true })).status === 400, "管理員要先取消身分才能停用");
  ok((await call("PUT", `/api/admin/users/${USER_UID}`, admin, { isAdmin: false })).status === 200, "取消管理員");
  ok((await call("GET", "/api/admin/users", user)).status === 403, "取消後不能再使用後台 API");

  // 6. 保護規則
  ok((await call("PUT", `/api/admin/users/${ADMIN_UID}`, admin, { disabled: true })).status === 400, "不能停用自己");
  ok((await call("PUT", `/api/admin/users/${ADMIN_UID}`, admin, { isAdmin: false })).status === 400, "不能取消自己的管理員身分");
  ok((await call("DELETE", `/api/admin/users/${ADMIN_UID}`, admin, { confirmEmail: ADMIN_EMAIL })).status === 400, "不能刪除自己");

  // 7. 停用／啟用
  ok((await call("PUT", `/api/admin/users/${USER_UID}`, admin, { disabled: true })).status === 200, "停用帳號");
  const disabledMe = await call("GET", "/api/me", user);
  ok(disabledMe.status === 403, `停用後原本的登入立即失效（${disabledMe.data?.error}）`);
  ok((await call("POST", "/api/chat", user, { message: "測試" })).status === 403, "停用後也不能用 AI");
  ok((await auth.getUser(USER_UID)).disabled === true, "Firebase 登入帳號同步停用");
  ok((await call("PUT", `/api/admin/users/${USER_UID}`, admin, { disabled: false })).status === 200, "啟用帳號");
  user = await idTokenFor(USER_UID); // 停用時已強制登出，重新登入
  ok((await call("GET", "/api/me", user)).status === 200, "啟用後重新登入可以使用");

  // 8. 後台畫面
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "#/admin?tab=users", { waitUntil: "networkidle" });
  const custom = await auth.createCustomToken(ADMIN_UID);
  await page.evaluate(async ([sdk, t]) => { const m = await import(`${sdk}/firebase-auth.js`); await m.signInWithCustomToken(m.getAuth(), t); }, [SDK, custom] as const);
  await page.waitForSelector(".admin-users-table tbody tr", { timeout: 30000 });
  ok(await page.locator(".admin-users-table tbody tr", { hasText: USER_EMAIL }).count() === 1, "帳號管理分頁列出測試會員");
  await page.locator(".admin-toolbar input[type=search]").fill(USER_EMAIL);
  await page.waitForTimeout(400);
  await page.locator(".admin-users").screenshot({ path: "logs/screenshots/admin-users.png" });
  await page.getByRole("tab", { name: /等級權限/ }).click();
  await page.waitForSelector(".tier-table");
  ok(await page.locator(".tier-table tbody tr").count() === 5, "等級權限分頁顯示次數與 4 個功能開關");
  await page.locator(".tier-table").screenshot({ path: "logs/screenshots/admin-tiers.png" });

  // 系統狀態
  const sys = await call("GET", "/api/admin/system", admin);
  ok(sys.status === 200 && typeof sys.data?.memoryMB?.rss === "number" && "commit" in sys.data, `系統狀態 API（記憶體 ${sys.data?.memoryMB?.rss} MB）`);
  ok((await call("GET", "/api/admin/system", user)).status === 403, "一般會員不能看系統狀態");
  await page.getByRole("tab", { name: /系統狀態/ }).click();
  await page.waitForSelector(".admin-system-table");
  ok(await page.locator(".admin-system-table tr", { hasText: "目前版本" }).count() === 1, "系統狀態分頁顯示目前版本");
  await page.locator(".admin-system").screenshot({ path: "logs/screenshots/admin-system.png" });

  // 9. 刪除
  ok((await call("DELETE", `/api/admin/users/${USER_UID}`, admin, { confirmEmail: "wrong@example.com" })).status === 400, "Email 不符時不刪除");
  ok((await call("DELETE", `/api/admin/users/${USER_UID}`, admin, { confirmEmail: USER_EMAIL })).status === 200, "輸入正確 Email 後刪除帳號");
  ok(!(await auth.getUser(USER_UID).catch(() => null)) && !(await db.collection("users").doc(USER_UID).get()).exists, "登入帳號與雲端資料都已刪除");
} finally {
  if (originalTiers.exists) await tiersRef.set(originalTiers.data()!);
  else await tiersRef.delete();
  const usage = await db.collection("usage").where("uid", "in", [ADMIN_UID, USER_UID]).get();
  for (const d of usage.docs) await d.ref.delete();
  for (const uid of [ADMIN_UID, USER_UID]) {
    await db.recursiveDelete(db.collection("users").doc(uid)).catch(() => {});
    await auth.deleteUser(uid).catch(() => {});
  }
  console.log("已刪除測試帳號與使用紀錄，並還原等級權限設定");
  console.log(`\n${results.filter(Boolean).length}/${results.length} PASS`);
  console.log("ERRORS:", errors.length ? "\n" + errors.join("\n") : "none");
  await browser.close();
  setTimeout(() => process.exit(0), 300);
}
