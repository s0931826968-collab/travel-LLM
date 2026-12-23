// 雲端同步端對端測試：用 Admin SDK 建立臨時測試帳號（custom token），在瀏覽器中登入，
// 驗證「訪客資料搬到雲端 → 修改同步 → 登出清除 → 再登入還原」，最後刪除測試帳號與資料。
// 需要：伺服器已啟動、Firebase Authentication 已啟用、.env 有 FIREBASE_WEB_API_KEY。
// 用法：npm run test:sync
import { readFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { chromium } from "playwright-core";
import { db } from "../../backend/firebase.js";

const BASE = process.env.BASE_URL ?? "http://localhost:5173/";
const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
const UID = `e2e-sync-${Date.now()}`;
// 用服務帳戶金鑰在本機簽發 custom token（不需要啟用 IAM Credentials API）
const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "./serviceAccountKey.json";
const signerApp = initializeApp({ credential: cert(JSON.parse(readFileSync(keyFile, "utf8"))) }, "e2e-signer");
const getAuth = () => getAdminAuth(signerApp);
const ok = (cond: unknown, msg: string) => console.log(cond ? "PASS" : "FAIL", msg);
const userRef = db.collection("users").doc(UID);

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));

const signIn = async () => {
  const token = await getAuth().createCustomToken(UID, { e2e: true });
  await page.evaluate(async ([sdk, t]) => {
    const m = await import(`${sdk}/firebase-auth.js`);
    await m.signInWithCustomToken(m.getAuth(), t);
  }, [SDK, token] as const);
};
// 注意：waitForFunction 若傳 async 函式，回傳的 Promise 一律視為成立、不會等待，所以在 Node 端輪詢
const waitSynced = async (timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if ((await page.evaluate(async () => (await import("/js/core/cloudSync.js")).syncStatus())) === "synced") return;
    await page.waitForTimeout(200);
  }
  throw new Error("等待雲端同步逾時");
};
const local = () => page.evaluate(async () => { const { store } = await import("/js/core/store.js"); const s = store.get(); return { favorites: s.favorites, trips: s.trips.map((t: any) => t.name) }; });

try {
  // 1. 訪客模式：先在瀏覽器存一些資料
  await page.goto(BASE + "#/trips", { waitUntil: "networkidle" });
  await page.waitForSelector(".account-login", { timeout: 10000 });
  ok(true, "未登入時顯示登入按鈕");
  await page.evaluate(async () => {
    const { store, newTrip } = await import("/js/core/store.js");
    store.toggleFavorite("jp-kyoto");
    store.toggleFavorite("fi-rovaniemi");
    store.saveTrip(newTrip({ name: "訪客時建立的行程" }));
  });

  // 2. 登入 → 訪客資料搬到雲端
  await signIn();
  await waitSynced();
  await page.waitForSelector(".account-btn", { timeout: 10000 });
  ok(true, "登入後顯示帳號選單");
  let doc = (await userRef.get()).data();
  let trips = await userRef.collection("trips").get();
  ok(doc?.favorites?.includes("jp-kyoto") && doc?.favorites?.includes("fi-rovaniemi"), `雲端收藏：${doc?.favorites}`);
  ok(trips.docs.some((d) => d.data().name === "訪客時建立的行程"), `雲端行程 ${trips.size} 筆`);

  // 3. 修改 → 同步
  await page.evaluate(async () => {
    const { store, newTrip } = await import("/js/core/store.js");
    store.toggleFavorite("jp-kyoto");
    store.saveTrip(newTrip({ name: "登入後建立的行程" }));
  });
  await page.waitForTimeout(2500);
  await waitSynced();
  doc = (await userRef.get()).data();
  trips = await userRef.collection("trips").get();
  ok(!doc?.favorites?.includes("jp-kyoto") && doc?.favorites?.includes("fi-rovaniemi"), "取消收藏已同步");
  ok(trips.size === 2, `新增行程已同步（${trips.size} 筆）`);
  const firstTrip = trips.docs.find((d) => d.data().name === "訪客時建立的行程")!;
  await page.evaluate(async (id) => { const { store } = await import("/js/core/store.js"); store.deleteTrip(id); }, firstTrip.id);
  await page.waitForTimeout(2500);
  await waitSynced();
  ok((await userRef.collection("trips").get()).size === 1, "刪除行程已同步");

  // 4. 登出 → 本機資料清除
  await page.evaluate(async () => (await import("/js/core/auth.js")).signOut());
  await page.waitForSelector(".account-login", { timeout: 10000 });
  let l = await local();
  ok(l.favorites.length === 0 && l.trips.length === 0, "登出後這台裝置的個人資料已清除");

  // 5. 重新整理後再登入 → 從雲端還原
  await page.reload({ waitUntil: "networkidle" });
  await signIn();
  await waitSynced();
  l = await local();
  ok(l.favorites.join() === "fi-rovaniemi" && l.trips.join() === "登入後建立的行程", `再次登入還原：${JSON.stringify(l)}`);
  await page.goto(BASE + "#/trips", { waitUntil: "networkidle" });
  await page.waitForSelector(".trip-card", { timeout: 5000 }).catch(() => {});
  ok((await page.locator(".trip-card").count()) === 1 && (await page.locator(".sync-banner").count()) === 0, "我的行程頁顯示雲端行程、不再顯示登入提示");

  // 6. 不能讀寫別人的資料：API 只用 token 裡的 uid
  const status = await page.evaluate(async () => (await fetch(document.querySelector<HTMLMetaElement>('meta[name="api-base"]')!.content + "/api/me", { headers: { Authorization: "Bearer forged" } })).status);
  ok(status === 401, "偽造的 token 會被拒絕");

  // 7. 會員中心：個人資料、統計、修改暱稱
  await page.goto(BASE + "#/account", { waitUntil: "networkidle" });
  await page.waitForSelector(".account-profile", { timeout: 10000 });
  ok((await page.locator(".account-stat").first().innerText()).includes("1"), "會員中心顯示行程統計");
  ok((await page.locator(".account-meta").innerText()).includes("加入日期"), "會員中心顯示加入日期");
  await page.getByRole("button", { name: "設定暱稱" }).click();
  await page.locator(".modal input").fill("測試旅人");
  await page.getByRole("button", { name: "儲存" }).click();
  await page.waitForFunction(() => document.querySelector(".account-profile h2")?.textContent === "測試旅人", null, { timeout: 10000 });
  await page.screenshot({ path: "logs/screenshots/account-signed-in.png", fullPage: true });
  doc = (await userRef.get()).data();
  ok(doc?.profile?.nickname === "測試旅人", "暱稱已存到雲端");
  ok((await page.locator(".account-btn").getAttribute("aria-label"))?.includes("測試旅人"), "導覽列帳號選單顯示暱稱");
  const tooLong = await page.evaluate(async () => {
    const { api } = await import("/js/core/api.js");
    return api.updateProfile({ nickname: "長".repeat(31) }).then(() => "accepted", (e: Error) => e.message);
  });
  ok(tooLong !== "accepted", `暱稱超過 30 字會被拒絕（${tooLong}）`);

  // 8. 刪除帳號：雲端資料與登入帳號都刪除
  await page.getByRole("button", { name: "刪除帳號" }).click();
  await page.getByRole("button", { name: "永久刪除帳號" }).click();
  await page.waitForSelector(".account-guest", { timeout: 15000 });
  const userGone = await getAuth().getUser(UID).then(() => false, () => true);
  ok(userGone && !(await userRef.get()).exists, "刪除帳號後登入帳號與雲端資料都已刪除");
} finally {
  await db.recursiveDelete(userRef);
  await getAuth().deleteUser(UID).catch(() => {});
  console.log("已刪除測試帳號與資料");
  console.log("\nERRORS:", errors.length ? "\n" + errors.join("\n") : "none");
  await browser.close();
  setTimeout(() => process.exit(0), 300);
}
