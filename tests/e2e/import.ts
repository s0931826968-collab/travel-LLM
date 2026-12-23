// 一鍵匯入端對端測試：搜尋草稿、排除重複、新增 2 筆、再搜尋不會重複、後台畫面。
// 新增的 2 筆會產生 embedding（2 次 Gemini embedding 呼叫），測試結束後連同測試帳號一起刪除。
// 需要：伺服器已啟動，且伺服器的 ADMIN_EMAILS 包含 E2E_ADMIN_EMAIL（預設 e2e-admin@example.com）。
// 用法：npm run test:import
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
const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "./serviceAccountKey.json";
const signerApp = initializeApp({ credential: cert(JSON.parse(readFileSync(keyFile, "utf8"))) }, "e2e-import-signer");
const auth = getAdminAuth(signerApp);
const results: boolean[] = [];
const ok = (cond: unknown, msg: string) => { results.push(Boolean(cond)); console.log(cond ? "PASS" : "FAIL", msg); };
const created: string[] = [];

const webKey = (await (await fetch(API + "api/config")).json()).firebase.apiKey as string;
async function idTokenFor(uid: string) {
  const custom = await auth.createCustomToken(uid);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${webKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }) });
  return (await r.json()).idToken as string;
}
async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API + path.replace(/^\//, ""), { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data: any = null;
  try { data = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, data };
}

await auth.createUser({ uid: ADMIN_UID, email: ADMIN_EMAIL, emailVerified: true, displayName: "測試管理員" });
await auth.createUser({ uid: USER_UID, email: `e2e-user-${stamp}@example.com`, emailVerified: true, displayName: "測試會員" });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const errors: string[] = [];

try {
  const admin = await idTokenFor(ADMIN_UID);
  const user = await idTokenFor(USER_UID);
  ok((await call("POST", "/api/admin/import/preview", user, { country: "台灣" })).status === 403, "一般會員不能使用一鍵匯入");
  ok((await call("POST", "/api/admin/import/preview", admin, { country: "火星" })).status === 400, "不支援的國家被拒絕");

  // 1. 搜尋
  const t0 = Date.now();
  const first = await call("POST", "/api/admin/import/preview", admin, { country: "台灣", count: 10 });
  const drafts = (first.data?.drafts ?? []) as any[];
  ok(first.status === 200 && drafts.length === 10, `台灣找到 ${drafts.length} 個景點（${Math.round((Date.now() - t0) / 1000)} 秒）`);
  ok(new Set(drafts.map((d) => d.id)).size === drafts.length && new Set(drafts.map((d) => d.qid)).size === drafts.length, "代碼與 Wikidata 項目都不重複");
  const existing = (await call("GET", "/api/admin/destinations", admin)).data as any[];
  const names = new Set(existing.map((d) => d.name));
  const ids = new Set(existing.map((d) => d.id));
  ok(drafts.every((d) => !names.has(d.data.name) && !ids.has(d.id)), "不包含資料庫裡已有的景點（名稱、代碼）");
  ok(!drafts.some((d) => /太魯閣|墾丁|阿里山|九份/.test(d.data.name)), "已有的太魯閣、墾丁、阿里山、九份被排除");
  ok(drafts.every((d) => d.data.location?.source === "Wikidata" && Number.isFinite(d.data.location.lat)), "座標都來自 Wikidata");
  ok(drafts.every((d) => d.data.description.includes("維基百科") && d.sources.wikipedia.startsWith("https://zh.wikipedia.org/")), "介紹都註明維基百科出處");
  ok(drafts.every((d) => !d.data.bestSeason && !d.data.budget && !d.data.foods.length && !d.data.tips.length), "沒有來源的欄位（季節、預算、美食、小提醒）留空");
  ok(drafts.every((d) => d.data.city && d.data.city !== "台灣"), `都有城市（${[...new Set(drafts.map((d) => d.data.city))].join("、")}）`);
  ok(drafts.every((d) => !d.data.image || (d.data.image.credit && d.data.image.sourceUrl)), "照片都有作者與來源");

  // 2. 再找一批：不會出現剛才列出的
  const more = await call("POST", "/api/admin/import/preview", admin, { country: "台灣", count: 5, exclude: drafts.map((d) => d.qid) });
  const moreQids = (more.data?.drafts ?? []).map((d: any) => d.qid);
  ok(more.status === 200 && moreQids.length > 0 && !moreQids.some((q: string) => drafts.some((d) => d.qid === q)), `「再找一批」找到 ${moreQids.length} 個新的`);

  // 3. 新增 2 筆，再搜尋時不會再出現
  for (const d of drafts.slice(0, 2)) {
    const r = await call("POST", "/api/admin/destinations", admin, { id: d.id, data: d.data, lookup: d.lookup });
    if (r.status === 201) created.push(d.id);
    ok(r.status === 201, `新增「${d.data.name}」`);
  }
  const saved = (await call("GET", "/api/admin/destinations", admin)).data as any[];
  const one = saved.find((d) => d.id === created[0]);
  ok(one?.lookup?.wikidata === drafts[0].qid && one?.location?.source === "Wikidata", "已存的景點保留 Wikidata 項目與座標來源");
  const again = await call("POST", "/api/admin/import/preview", admin, { country: "台灣", count: 10 });
  const againQids = (again.data?.drafts ?? []).map((d: any) => d.qid);
  ok(!againQids.includes(drafts[0].qid) && !againQids.includes(drafts[1].qid), "已新增的景點不會再被找出來");

  // 4. 後台畫面
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "#/admin?tab=import", { waitUntil: "networkidle" });
  const custom = await auth.createCustomToken(ADMIN_UID);
  await page.evaluate(async ([sdk, t]) => { const m = await import(`${sdk}/firebase-auth.js`); await m.signInWithCustomToken(m.getAuth(), t); }, [SDK, custom] as const);
  await page.waitForSelector(".admin-import select", { timeout: 30000 });
  await page.locator(".admin-import select").nth(1).selectOption("5");
  await page.getByRole("button", { name: /搜尋 5 個景點/ }).click();
  await page.waitForSelector(".admin-import-item", { timeout: 120000 });
  ok(await page.locator(".admin-import-item").count() === 5, "畫面列出 5 個草稿，預設全選");
  ok(await page.getByRole("button", { name: /新增勾選的 5 個/ }).isEnabled(), "「新增勾選的 5 個」按鈕可以按");
  await page.locator(".admin-import-item input[type=checkbox]").first().uncheck();
  ok(await page.getByRole("button", { name: /新增勾選的 4 個/ }).count() === 1, "取消勾選後數量更新");
  await page.locator(".admin-import").screenshot({ path: "logs/screenshots/admin-import.png" });
  await page.getByRole("tab", { name: /景點管理/ }).click();
  await page.waitForSelector(".admin-dest-table tbody tr");
  ok(await page.locator(".admin-dest-table tbody tr", { hasText: created[0] }).locator(".tag", { hasText: "待補資料" }).count() === 1, "景點管理標示匯入的景點「待補資料」");
} finally {
  for (const id of created) {
    await db.collection("destinations").doc(id).delete().catch(() => {});
    await db.collection("destinationsTrash").doc(id).delete().catch(() => {});
  }
  for (const uid of [ADMIN_UID, USER_UID]) {
    await db.recursiveDelete(db.collection("users").doc(uid)).catch(() => {});
    await auth.deleteUser(uid).catch(() => {});
  }
  const usage = await db.collection("usage").where("uid", "in", [ADMIN_UID, USER_UID]).get();
  for (const d of usage.docs) await d.ref.delete();
  console.log(`已刪除測試新增的景點（${created.join("、") || "無"}）與測試帳號`);
  console.log(`\n${results.filter(Boolean).length}/${results.length} PASS`);
  console.log("ERRORS:", errors.length ? "\n" + errors.join("\n") : "none");
  await browser.close();
  setTimeout(() => process.exit(0), 300);
}
