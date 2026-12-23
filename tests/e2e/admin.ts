// 管理後台端對端測試：建立臨時管理員與一般帳號，驗證權限、新增、編輯、精選、刪除到回收桶、還原，
// 最後刪除測試帳號與測試景點，並把首頁精選還原成測試前的狀態。
// 需要：伺服器已啟動，且伺服器的 ADMIN_EMAILS 包含 E2E_ADMIN_EMAIL（預設 e2e-admin@example.com）。
// 用法：npm run test:admin
import { readFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { chromium } from "playwright-core";
import { db } from "../../backend/firebase.js";

const BASE = process.env.BASE_URL ?? "http://localhost:5173/";
const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "e2e-admin@example.com";
const stamp = Date.now();
const ADMIN_UID = `e2e-admin-${stamp}`;
const USER_UID = `e2e-user-${stamp}`;
const DEST_ID = `e2e-test-${stamp}`;
const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "./serviceAccountKey.json";
const signerApp = initializeApp({ credential: cert(JSON.parse(readFileSync(keyFile, "utf8"))) }, "e2e-admin-signer");
const auth = getAdminAuth(signerApp);
const ok = (cond: unknown, msg: string) => console.log(cond ? "PASS" : "FAIL", msg);
const destRef = db.collection("destinations").doc(DEST_ID);
const trashRef = db.collection("destinationsTrash").doc(DEST_ID);

const originalFeatured = (await db.collection("destinations").where("featured", "==", true).get()).docs.map((d) => ({ id: d.id, order: d.data().featuredOrder }));
await auth.createUser({ uid: ADMIN_UID, email: ADMIN_EMAIL, emailVerified: true, displayName: "測試管理員" });
await auth.createUser({ uid: USER_UID, email: `e2e-user-${stamp}@example.com`, emailVerified: true });

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));

/** 輪詢直到條件成立（注意：page.waitForFunction 傳 async 函式不會等待） */
const until = async (fn: () => Promise<boolean>, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
};

const signIn = async (uid: string) => {
  const token = await auth.createCustomToken(uid);
  await page.evaluate(async ([sdk, t]) => {
    const m = await import(`${sdk}/firebase-auth.js`);
    await m.signInWithCustomToken(m.getAuth(), t);
  }, [SDK, token] as const);
};
const idToken = () => page.evaluate(async (sdk) => (await import(`${sdk}/firebase-auth.js`)).getAuth().currentUser?.getIdToken(), SDK);
const status = (path: string, token?: string, method = "GET") =>
  page.evaluate(async ([p, t, m]) => (await fetch(document.querySelector<HTMLMetaElement>('meta[name="api-base"]')!.content + p, { method: m, headers: t ? { Authorization: `Bearer ${t}` } : {} })).status, [path, token ?? "", method] as const);

try {
  await page.goto(BASE + "#/admin", { waitUntil: "networkidle" });

  // 1. 權限
  ok((await status("/api/admin/destinations")) === 401, "未登入呼叫管理 API → 401");
  ok((await status("/api/destinations", undefined, "POST")) === 404, "公開的新增景點 API 已移除");
  await page.waitForSelector("text=請先登入", { timeout: 10000 });
  ok(true, "未登入時後台顯示請先登入");
  await signIn(USER_UID);
  await page.waitForSelector("text=你沒有管理權限", { timeout: 15000 });
  ok((await status("/api/admin/destinations", await idToken())) === 403, "一般會員看到「沒有管理權限」，API 回 403");
  ok((await page.locator('a[href="#/admin"]').count()) === 0, "一般會員的帳號選單沒有管理後台");
  await page.evaluate(async (sdk) => (await import(`${sdk}/firebase-auth.js`)).signOut((await import(`${sdk}/firebase-auth.js`)).getAuth()), SDK);
  await page.waitForSelector(".account-login", { timeout: 10000 });

  // 2. 管理員登入 → 列表
  await signIn(ADMIN_UID);
  await page.waitForSelector(".admin-table tbody tr", { timeout: 20000 });
  const total = await db.collection("destinations").count().get();
  const rows = await page.locator(".admin-table tbody tr").count();
  ok(rows === total.data().count, `管理員看到全部景點（${rows} 筆）`);
  ok((await page.locator('a[href="#/admin"]').count()) > 0, "管理員的帳號選單有管理後台");
  await page.locator(".admin-toolbar input[type=search]").fill("京都");
  await page.waitForTimeout(400);
  ok((await page.locator(".admin-table tbody tr").count()) >= 1 && (await page.locator(".admin-table tbody tr").first().innerText()).includes("京都"), "搜尋「京都」有結果");
  await page.locator(".admin-toolbar input[type=search]").fill("");

  // 3. 新增（含驗證錯誤、查詢座標與照片）
  await page.getByRole("button", { name: "新增景點" }).click();
  const modal = page.locator("dialog.modal");
  await modal.getByRole("button", { name: "建立景點" }).click();
  ok((await modal.locator(".alert.danger").innerText()).includes("代碼"), "必填欄位沒填時顯示錯誤");
  await modal.locator('input[name="id"]').fill(DEST_ID);
  await modal.locator('input[name="name"]').fill("測試景點");
  await modal.locator('select[name="country"]').selectOption("日本");
  await modal.locator('input[name="city"]').fill("京都府");
  await modal.locator('textarea[name="description"]').fill("端對端測試用的景點，測試結束會刪除。");
  await modal.locator('input[name="months"][value="4"]').check();
  await modal.locator('input[name="categories"][value="culture"]').check();
  await modal.locator('input[name="tags"]').fill("測試、寺廟");
  await modal.locator('input[name="daysMin"]').fill("2");
  await modal.locator('input[name="daysMax"]').fill("3");
  await modal.locator('input[name="geoQuery"]').fill("Kiyomizu-dera, Kyoto");
  await modal.locator('input[name="wikiTitle"]').fill("清水寺");
  await modal.getByRole("button", { name: "查詢座標與照片" }).click();
  await modal.getByRole("button", { name: "套用座標" }).click({ timeout: 30000 });
  await modal.getByRole("button", { name: "套用照片" }).click({ timeout: 30000 });
  await modal.getByRole("button", { name: "建立景點" }).click();
  await page.waitForSelector("dialog.modal", { state: "detached", timeout: 30000 });
  let doc = (await destRef.get()).data();
  ok(doc?.name === "測試景點" && doc?.country === "日本" && doc?.months?.join() === "4" && doc?.days?.max === 3, "新增的景點已寫入資料庫");
  ok(doc?.embedding && doc?.location?.source === "OpenStreetMap Nominatim" && doc?.image?.license, `座標與照片來自可信來源（${doc?.location?.lat}, ${doc?.location?.lng}｜${doc?.image?.license}）`);
  ok(Array.isArray(doc?.embedding?.toArray?.()) && doc!.embedding.toArray().length === 384, "已產生 384 維向量（AI 檢索可用）");

  // 4. 編輯
  await page.locator(".admin-toolbar input[type=search]").fill(DEST_ID);
  await page.waitForTimeout(400);
  await page.locator(".admin-table tbody tr").first().getByRole("button", { name: "編輯" }).click();
  await modal.locator('input[name="name"]').fill("測試景點（已修改）");
  await modal.getByRole("button", { name: "儲存變更" }).click();
  await page.waitForSelector("dialog.modal", { state: "detached", timeout: 30000 });
  doc = (await destRef.get()).data();
  ok(doc?.name === "測試景點（已修改）" && doc?.location, "編輯後名稱更新、座標保留");

  // 5. 首頁精選
  await page.locator(".admin-table tbody tr").first().locator('button[aria-label^="加入首頁精選"]').click();
  await until(async () => (await destRef.get()).data()?.featured === true);
  doc = (await destRef.get()).data();
  ok(doc?.featured === true && doc?.featuredOrder === originalFeatured.length + 1, `加入首頁精選（第 ${doc?.featuredOrder} 個）`);
  await page.getByRole("tab", { name: /首頁精選/ }).click();
  const featuredNames = await page.locator(".admin-featured-list li b").allInnerTexts();
  ok(featuredNames.includes("測試景點（已修改）"), "首頁精選分頁列出這個景點");
  await page.goto(BASE + "#/", { waitUntil: "networkidle" });
  await page.waitForSelector(".grid-cards .dest-card", { timeout: 10000 });
  const homeNames = await page.locator(".section .grid-cards").first().locator(".dest-card h3").allInnerTexts();
  ok(homeNames.includes("測試景點（已修改）"), `首頁精選目的地顯示這個景點（${homeNames.length} 張卡片）`);

  // 6. 刪除 → 回收桶 → 還原
  await page.goto(BASE + "#/admin", { waitUntil: "networkidle" });
  await page.waitForSelector(".admin-table tbody tr", { timeout: 20000 });
  await page.locator(".admin-toolbar input[type=search]").fill(DEST_ID);
  await page.waitForTimeout(400);
  await page.locator(".admin-table tbody tr").first().getByRole("button", { name: "刪除" }).click();
  await page.getByRole("button", { name: "移到回收桶" }).click();
  await until(async () => !(await destRef.get()).exists);
  ok(!(await destRef.get()).exists && (await trashRef.get()).exists, "刪除後移到回收桶，不再出現在景點資料");
  ok((await trashRef.get()).data()?.featured === false, "刪除時自動取消首頁精選");
  await page.getByRole("tab", { name: /回收桶/ }).click();
  await page.locator(".admin-trash li", { hasText: DEST_ID }).getByRole("button", { name: "還原" }).click();
  await until(async () => (await destRef.get()).exists);
  ok((await destRef.get()).exists && !(await trashRef.get()).exists, "從回收桶還原");
  ok(Array.isArray((await destRef.get()).data()?.embedding?.toArray?.()), "還原後向量仍在");
} finally {
  await destRef.delete().catch(() => {});
  await trashRef.delete().catch(() => {});
  // 首頁精選還原成測試前的狀態
  const now = await db.collection("destinations").where("featured", "==", true).get();
  const batch = db.batch();
  for (const d of now.docs) if (!originalFeatured.some((o) => o.id === d.id)) batch.set(d.ref, { featured: false, featuredOrder: null }, { merge: true });
  for (const o of originalFeatured) batch.set(db.collection("destinations").doc(o.id), { featured: true, featuredOrder: o.order }, { merge: true });
  await batch.commit();
  for (const uid of [ADMIN_UID, USER_UID]) {
    await db.recursiveDelete(db.collection("users").doc(uid)).catch(() => {});
    await auth.deleteUser(uid).catch(() => {});
  }
  console.log("已刪除測試帳號、測試景點，並還原首頁精選");
  console.log("\nERRORS:", errors.length ? "\n" + errors.join("\n") : "none");
  await browser.close();
  setTimeout(() => process.exit(0), 300);
}
