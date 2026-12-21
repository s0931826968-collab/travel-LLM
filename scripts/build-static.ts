/**
 * 建置靜態前端到 dist/（部署到 Cloudflare Pages，後端留在 Render）。
 *  - 複製 public/、shared/ 與第三方套件
 *  - 把景點目錄產生成 /catalog/destinations.json，由 CDN 快取
 *  - 寫入 API 網址與安全標頭（_headers，和後端共用 src/security.ts）
 *
 * 環境變數：
 *  API_BASE     後端網址，例如 https://travel-llm-t92z.onrender.com（在 Cloudflare 上建置時必填）
 * 目錄來源：有 API_BASE 時抓線上最新資料，抓不到則用 repo 裡的 data/destinations.json。
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { DestinationSchema, type PublicDestination } from "../src/destinationSchema.js";
import { securityHeaders } from "../src/security.js";

const OUT = "dist";
const CATALOG = "/catalog/destinations.json";
const apiBase = (process.env.API_BASE ?? "").trim().replace(/\/+$/, "");
if (process.env.CF_PAGES && !apiBase) throw new Error("請在 Cloudflare Pages 的環境變數設定 API_BASE（後端網址）");
const apiOrigin = apiBase ? new URL(apiBase).origin : "";
if (apiBase && apiOrigin !== apiBase) throw new Error("API_BASE 只能是網址本身，不能包含路徑");

function clean(raw: unknown): PublicDestination[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error("景點目錄是空的");
  return raw.map((d) => ({ id: String(d.id), ...DestinationSchema.parse(d) }));
}

/** Render 免費方案可能在休眠：喚醒約需 1 分鐘，期間可能回 502 */
async function wakeApi() {
  for (let i = 0; i < 10; i++) {
    const ok = await fetch(`${apiBase}/api/health`, { signal: AbortSignal.timeout(75_000) }).then((r) => r.ok, () => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 5000));
  }
}

async function loadCatalog(): Promise<{ list: PublicDestination[]; from: string }> {
  if (apiBase) {
    try {
      await wakeApi();
      const res = await fetch(`${apiBase}/api/destinations`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { list: clean(await res.json()), from: apiBase };
    } catch (err) {
      console.warn(`⚠️ 無法從後端取得景點（${(err as Error).message}），改用 data/destinations.json`);
    }
  }
  return { list: clean(JSON.parse(await readFile("data/destinations.json", "utf-8"))), from: "data/destinations.json" };
}

const { list, from } = await loadCatalog();
await rm(OUT, { recursive: true, force: true });
await cp("public", OUT, { recursive: true });
await cp("shared/taxonomy.js", `${OUT}/shared/taxonomy.js`);
for (const [src, dst] of [
  ["leaflet/dist/leaflet.js", "leaflet/leaflet.js"],
  ["leaflet/dist/leaflet.css", "leaflet/leaflet.css"],
  ["leaflet/dist/images", "leaflet/images"],
  ["sortablejs/Sortable.min.js", "sortablejs/Sortable.min.js"],
  ["lucide/dist/umd/lucide.min.js", "lucide/lucide.min.js"],
]) await cp(`node_modules/${src}`, `${OUT}/vendor/${dst}`, { recursive: true });

await mkdir(`${OUT}/catalog`, { recursive: true });
await writeFile(OUT + CATALOG, JSON.stringify(list));

let html = await readFile(`${OUT}/index.html`, "utf-8");
for (const [name, value] of [["api-base", apiBase], ["static-catalog", CATALOG]]) {
  const tag = `<meta name="${name}" content="" />`;
  if (!html.includes(tag)) throw new Error(`index.html 找不到 ${tag}`);
  html = html.replace(tag, `<meta name="${name}" content="${value.replace(/["<>&]/g, "")}" />`);
}
await writeFile(`${OUT}/index.html`, html);

const headers = Object.entries(securityHeaders({ apiOrigin, https: true })).map(([k, v]) => `  ${k}: ${v}`).join("\n");
await writeFile(`${OUT}/_headers`, `/*
${headers}

/catalog/*
  Cache-Control: public, max-age=300, stale-while-revalidate=86400

/vendor/*
  Cache-Control: public, max-age=86400
`);
console.log(`✅ dist/ 建置完成：${list.length} 個景點（來源：${from}），API：${apiBase || "同一個網址"}`);
