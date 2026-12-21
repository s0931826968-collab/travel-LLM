// 冒煙測試：每個頁面 × 桌機／平板／手機（同時進行），檢查 console 錯誤（含 CSP 違規）、HTTP 錯誤與水平捲軸，並存截圖。
import { chromium } from "playwright-core";
import fs from "node:fs";
const OUT = process.argv[2] ?? "logs/screenshots";
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL ?? "http://localhost:3000/";
// 預設使用本機已安裝的 Edge；可用 BROWSER_CHANNEL=chrome 改用 Chrome
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "msedge", headless: true });
const sizes = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, mobile: { width: 390, height: 844 } };
const routes = ["#/", "#/explore", "#/destination/jp-kyoto", "#/planner", "#/trips", "#/favorites", "#/quiz", "#/compare", "#/account", "#/admin", "#/privacy", "#/nope"];
const problems = [];
await Promise.all(Object.entries(sizes).map(async ([sname, vp]) => {
  const ctx = await browser.newContext({ viewport: vp, locale: "zh-TW" });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && problems.push(`[${sname}] console: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`[${sname}] pageerror ${page.url()}: ${e.message}`));
  // 地圖縮放或換頁時會取消還沒載完的圖磚，不算錯誤
  page.on("requestfailed", (r) => !(new URL(r.url()).hostname.endsWith(".tile.openstreetmap.org") && r.failure()?.errorText === "net::ERR_ABORTED") && problems.push(`[${sname}] reqfail ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => r.status() >= 400 && problems.push(`[${sname}] HTTP ${r.status()} ${r.url()}`));
  for (const r of routes) {
    await page.goto(BASE + r, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) problems.push(`[${sname}] ${r} horizontal overflow ${overflow}px`);
    const txt = (await page.locator("main").innerText()).slice(0, 80).replace(/\s+/g, " ");
    console.log(sname, r, "|", txt);
    await page.screenshot({ path: `${OUT}/${sname}-${r.replace(/[#/]/g, "_") || "home"}.png`, fullPage: false });
  }
  await ctx.close();
}));
await browser.close();
console.log("\nPROBLEMS:", problems.length ? "\n" + [...new Set(problems)].join("\n") : "none");
process.exitCode = problems.length ? 1 : 0;
