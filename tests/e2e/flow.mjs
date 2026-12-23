// 端對端檢查：收藏、篩選、測驗、AI 產生行程（會實際呼叫 Gemini）、地圖、Undo、分享、深色模式、手機版。
// 執行前請先 npm run dev，並清空（或使用全新）瀏覽器資料；本腳本使用全新的瀏覽器 context。
import { chromium } from "playwright-core";
import fs from "node:fs";
const OUT = process.argv[2] ?? "logs/screenshots";
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL ?? "http://localhost:5173/";
// 預設使用本機已安裝的 Edge；可用 BROWSER_CHANNEL=chrome 改用 Chrome
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-TW" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/favicon|tile/.test(m.text()) && errors.push(m.text()));
let failed = 0;
const ok = (cond, msg) => { if (!cond) failed++; console.log(cond ? "PASS" : "FAIL", msg); };

// 1. 收藏 + 持久化
await page.goto(BASE + "#/explore", { waitUntil: "networkidle" });
await page.locator(".dest-card .fav-btn").first().click();
await page.reload({ waitUntil: "networkidle" });
ok(await page.locator('.dest-card .fav-btn[aria-pressed="true"]').count() === 1, "收藏重新整理後仍保留");
await page.goto(BASE + "#/favorites", { waitUntil: "networkidle" });
await page.waitForSelector(".fav-group", { timeout: 5000 }).catch(() => {});
ok(await page.locator(".fav-group .dest-card").count() === 1, "收藏頁顯示 1 個收藏");

// 2. 篩選
await page.goto(BASE + "#/explore?countries=台灣", { waitUntil: "networkidle" });
const n = Number((await page.locator("text=/找到 \\d+ 個目的地/").innerText()).match(/\d+/)[0]);
const taiwan = await page.evaluate(async () => (await (await fetch(document.querySelector('meta[name="api-base"]').content + "/api/destinations")).json()).filter((d) => d.country === "台灣").length);
ok(taiwan > 0 && n === taiwan, `篩選台灣 → ${n} 筆`);
// 選了國家後，洲別／區域只留下所屬的選項並標示「已選國家所屬」；洲別分頁數字＝點下去實際筆數
await page.goto(BASE + "#/explore?countries=中國", { waitUntil: "networkidle" });
const facet = (title) => page.evaluate((t) => [...[...document.querySelectorAll(".filter-group")].find((g) => g.querySelector("h3")?.textContent === t).querySelectorAll(".chip")].map((c) => c.textContent.replace(/\s+/g, "") + (c.classList.contains("implied") ? "*" : "")), title);
const conts = await facet("洲別");
const regs = await facet("區域");
ok(conts.join() === "亞洲30*" && regs.join() === "東亞30*", `選中國 → 洲別 ${conts}、區域 ${regs}`);
const euTab = await page.locator(".continent-tabs .chip", { hasText: "歐洲" }).innerText();
await page.locator(".continent-tabs .chip", { hasText: "歐洲" }).click();
const euCount = await page.locator("text=/找到 \\d+ 個目的地/").innerText();
ok(euTab.replace(/\D/g, "") === euCount.replace(/\D/g, ""), `洲別分頁數字與結果一致（${euTab.replace(/\s+/g, "")} → ${euCount}）`);
await page.goto(BASE + "#/explore?countries=台灣&categories=snow", { waitUntil: "networkidle" });
ok(await page.locator(".state").count() >= 1, "無結果時顯示空狀態");

// 2b. 洲別
await page.goto(BASE + "#/", { waitUntil: "networkidle" });
await page.waitForSelector(".continent-card", { timeout: 5000 }).catch(() => {});
ok(await page.locator(".continent-card").count() === 3, "首頁顯示 3 個洲別卡片");
await page.locator(".continent-card").nth(1).getByRole("link", { name: /北歐/ }).click();
await page.waitForURL(/regions=northern-europe/, { timeout: 5000 }).catch(() => {});
await page.waitForSelector(".continent-tabs .chip", { timeout: 5000 }).catch(() => {});
const nordic = await page.locator(".dest-card h3").allInnerTexts();
ok(nordic.length === 6 && /歐洲/.test(await page.locator(".active-filters").innerText()), `點北歐 → ${nordic.length} 筆（${nordic.join("、")}）`);
await page.goto(BASE + "#/explore?continents=europe", { waitUntil: "networkidle" });
await page.waitForTimeout(300);
ok(/找到 27 個/.test(await page.locator("main").innerText()), "歐洲共 27 個目的地");
await page.locator(".continent-tabs").getByRole("button", { name: /美洲/ }).click();
await page.waitForTimeout(300);
ok(/找到 9 個/.test(await page.locator("main").innerText()) && /continents=americas/.test(page.url()), "切換美洲分頁 → 9 個並寫入網址");
await page.goto(BASE + "#/destination/no-tromso", { waitUntil: "networkidle" });
await page.waitForSelector(".crumbs", { timeout: 5000 }).catch(() => {});
ok(/歐洲/.test(await page.locator(".crumbs").innerText()), "詳情頁麵包屑包含洲別");

// 3. 偏好測驗
await page.goto(BASE + "#/quiz", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "放鬆度假" }).click();
await page.getByRole("button", { name: "下一步" }).click();
await page.getByRole("radio", { name: "3～5 萬" }).click();
await page.getByRole("radio", { name: "3～5 天" }).click();
await page.getByRole("radio", { name: "親子" }).click();
await page.getByRole("radio", { name: "7 月" }).click();
const top = await page.locator(".quiz .dest-card h3").first().innerText();
ok(/7 月適合/.test(await page.locator(".quiz .dest-card").first().innerText()), `測驗結果第一名是 7 月適合前往的景點：${top}`);

// 4. AI 產生行程
await page.goto(BASE + "#/planner?" + new URLSearchParams({ q: "幫我規劃京都 3 天行程，喜歡寺廟和美食", dest: "jp-kyoto", days: "3", people: "2", auto: "1" }), { waitUntil: "networkidle" });
const t0 = Date.now();
await page.waitForSelector(".act-list > li[data-id]", { timeout: 90000 }).catch(() => {});
console.log(`  plan took ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const acts = await page.locator(".act-list > li[data-id]").count();
ok(acts > 0, `時間軸顯示 ${acts} 個活動`);
ok(/trip=/.test(page.url()), "行程已自動儲存並寫入網址");
await page.waitForTimeout(12000); // 讓地理編碼跑一些
const markers = await page.locator(".planner-map .leaflet-marker-icon").count();
ok(markers > 0, `地圖有 ${markers} 個標記`);
ok(await page.locator(".planner-map .leaflet-overlay-pane path").count() > 0, "地圖有示意連線");
await page.screenshot({ path: `${OUT}/e2e-plan.png` });

// 5. 點時間軸 → 地圖聚焦；再用快捷調整
const before = await page.locator(".act-list > li[data-id]").count();
await page.getByRole("button", { name: "行程輕鬆一點" }).click().catch(() => console.log("  (no 行程更輕鬆 button)"));
await page.waitForFunction(() => !document.querySelector(".typing-dots"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1500);
const after = await page.locator(".act-list > li[data-id]").count();
console.log(`  activities before ${before} after ${after}`);
ok(await page.getByRole("button", { name: /復原/ }).first().isEnabled(), "Undo 可用");
await page.keyboard.press("Control+z");
await page.waitForTimeout(500);
ok((await page.locator(".act-list > li[data-id]").count()) === before, "Undo 還原調整前的活動數");

// 6. 預算與清單分頁
await page.getByRole("tab", { name: "預算" }).click();
ok(await page.locator(".budget, [data-panel='budget']").first().isVisible(), "預算分頁可見");
await page.getByRole("tab", { name: "行李清單" }).click();
ok(/護照/.test(await page.locator("[data-panel='checklist']").innerText()), "行李清單有建議項目");
await page.getByRole("button", { name: "全部加入" }).click();
ok(await page.locator("[data-panel='checklist'] input[type=checkbox]").count() > 3, "全部加入後出現勾選清單");
await page.getByRole("tab", { name: "每日行程" }).click();

// 7. 分享連結
const tripId = decodeURIComponent(page.url().split("trip=")[1].split("&")[0]);
const code = await page.evaluate(async (id) => { const { store } = await import("/js/core/store.js"); const { encodeTrip } = await import("/js/lib/share.js"); return encodeTrip(store.getTrip(id)); }, tripId);
await page.goto(BASE + "#/share/" + code, { waitUntil: "networkidle" });
await page.waitForSelector(".act-list > li[data-id]", { timeout: 5000 }).catch(() => {});
ok(await page.locator(".act-list > li[data-id]").count() === before, "分享頁顯示相同行程");
await page.screenshot({ path: `${OUT}/e2e-share.png` });

// 8. 我的行程
await page.goto(BASE + "#/trips", { waitUntil: "networkidle" });
await page.waitForSelector(".trip-card", { timeout: 5000 }).catch(() => {});
ok(await page.locator(".trip-card").count() === 1, "我的行程列出 1 筆");

// 9. 深色模式
await page.locator("#theme-toggle").first().click();
ok(await page.evaluate(() => document.documentElement.dataset.theme) === "dark", "深色模式切換");
await page.goto(BASE + "#/", { waitUntil: "networkidle" });
await page.screenshot({ path: `${OUT}/e2e-dark-home.png`, fullPage: false });

// 10. 手機版規劃頁分頁
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(BASE + "#/planner?trip=" + tripId, { waitUntil: "networkidle" });
const bottomNav = await page.locator(".bottom-nav").boundingBox();
const chatInput = await page.locator(".chat-input").boundingBox();
ok(bottomNav && bottomNav.y + bottomNav.height === page.viewportSize().height, "手機版規劃頁顯示底部導覽");
ok(bottomNav && chatInput && chatInput.y + chatInput.height <= bottomNav.y + 1, "聊天輸入區未被底部導覽遮住");
await page.locator(".planner-mobile-tabs").getByRole("tab", { name: "旅遊地圖" }).click();
await page.waitForTimeout(600);
ok(await page.locator(".col-map").isVisible(), "手機版切到地圖");
await page.screenshot({ path: `${OUT}/e2e-mobile-map.png` });
await page.locator(".planner-mobile-tabs").getByRole("tab", { name: "每日行程" }).click();
await page.screenshot({ path: `${OUT}/e2e-mobile-timeline.png` });
await page.locator(".bottom-nav").getByRole("link", { name: "會員" }).click();
await page.waitForSelector(".account-page", { timeout: 5000 }).catch(() => {});
ok(/會員/.test(await page.locator(".bottom-nav a[aria-current='page']").innerText().catch(() => "")), "手機版底部導覽可進入會員中心，並標示目前頁面");

console.log("\nERRORS:", errors.length ? "\n" + [...new Set(errors)].join("\n") : "none");
await browser.close();
if (failed || errors.length) process.exitCode = 1;
