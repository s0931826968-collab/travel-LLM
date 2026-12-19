/**
 * 為景點補上「可信來源」的座標與照片，結果寫入 data/enrichment.json（可審閱、可版本控制）。
 *  - 座標：OpenStreetMap Nominatim（遵守 1 秒 1 次的使用限制）
 *  - 照片：維基百科條目的代表圖（先查中文維基，找不到再查英文維基 wikiTitleEn），取自 Wikimedia Commons，並記錄作者與授權
 *  - 已經有座標或照片的景點會沿用 data/enrichment.json 的結果，不重新查詢
 * 用法：npm run enrich
 */
import { readFile, writeFile } from "node:fs/promises";

const UA = "travel-rag-demo/1.0 (educational project)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Seed { id: string; name: string; geoQuery: string; wikiTitle: string; wikiTitleEn?: string }

async function getJson(url: string, tries = 4): Promise<any> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" } });
    if (res.ok) return res.json();
    if (res.status === 429 && i < tries) {
      const wait = Number(res.headers.get("retry-after") ?? 0) * 1000 || 5000 * (i + 1);
      console.warn(`429, retry in ${wait}ms`);
      await sleep(wait);
      continue;
    }
    throw new Error(`${res.status} ${url}`);
  }
}

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
/** 去掉 HTML、解碼實體，並把「Unknown authorUnknown author」這類重複文字合併 */
const stripHtml = (s = "") => {
  const t = decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  const m = t.match(/^(.+?)\s*\1$/);
  return m ? m[1] : t;
};

async function geocode(q: string) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=zh-TW&q=${encodeURIComponent(q)}`;
  const [hit] = await getJson(url);
  if (!hit) return null;
  return {
    lat: Number(Number(hit.lat).toFixed(5)),
    lng: Number(Number(hit.lon).toFixed(5)),
    displayName: hit.display_name as string,
    source: "OpenStreetMap Nominatim",
    sourceUrl: `https://www.openstreetmap.org/${hit.osm_type}/${hit.osm_id}`,
  };
}

/** 一次查詢所有條目的代表圖（減少請求數，避免被限流） */
async function wikiImages(titles: string[], lang = "zh") {
  const page = await getJson(
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=name&pilicense=free&titles=${encodeURIComponent(titles.join("|"))}`,
  );
  // 標題可能經過正規化或重新導向，建立「原始標題 → 最終標題」對照
  const alias = new Map<string, string>();
  for (const n of [...(page.query?.normalized ?? []), ...(page.query?.redirects ?? [])]) alias.set(n.from, n.to);
  const resolve = (t: string) => { let x = t; while (alias.has(x)) x = alias.get(x)!; return x; };
  const fileByTitle = new Map<string, string>();
  for (const p of Object.values<any>(page.query?.pages ?? {})) if (p.pageimage) fileByTitle.set(p.title, p.pageimage);

  const files = [...new Set(fileByTitle.values())];
  const infoByFile = new Map<string, any>();
  if (files.length) {
    await sleep(1000);
    const info = await getJson(
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1280&titles=${encodeURIComponent(files.map((f) => "File:" + f).join("|"))}`,
    );
    const fnorm = new Map<string, string>();
    for (const n of info.query?.normalized ?? []) fnorm.set(n.to, n.from);
    for (const p of Object.values<any>(info.query?.pages ?? {})) {
      const ii = p.imageinfo?.[0];
      if (!ii) continue;
      const meta = ii.extmetadata ?? {};
      const key = (fnorm.get(p.title) ?? p.title).replace(/^File:/, "");
      infoByFile.set(key, {
        url: ii.thumburl ?? ii.url,
        credit: stripHtml(meta.Artist?.value) || "Wikimedia Commons",
        license: stripHtml(meta.LicenseShortName?.value) || "",
        sourceUrl: ii.descriptionurl as string,
      });
      infoByFile.set(p.title.replace(/^File:/, ""), infoByFile.get(key));
    }
  }
  const result = new Map<string, any>();
  for (const t of titles) {
    const file = fileByTitle.get(resolve(t));
    const img = file ? infoByFile.get(file) ?? infoByFile.get(file.replace(/_/g, " ")) : null;
    result.set(t, img ?? null);
  }
  return result;
}

const seeds: Seed[] = JSON.parse(await readFile("data/destinations.json", "utf-8"));
let previous: Record<string, any> = {};
try { previous = JSON.parse(await readFile("data/enrichment.json", "utf-8")); } catch { /* first run */ }

const out: Record<string, any> = {};
for (const s of seeds) {
  let location = previous[s.id]?.location ?? null;
  if (!location) {
    try { location = await geocode(s.geoQuery); } catch (e) { console.warn("geocode failed", s.id, e); }
    await sleep(1100);
  }
  out[s.id] = { location, image: null };
}
/** 分批查詢（維基 API 每次最多 50 個標題） */
async function imagesFor(titles: string[], lang: string) {
  const all = new Map<string, any>();
  for (let i = 0; i < titles.length; i += 40) {
    const part = await wikiImages(titles.slice(i, i + 40), lang);
    for (const [k, v] of part) all.set(k, v);
    await sleep(1000);
  }
  return all;
}
const need = seeds.filter((s) => !previous[s.id]?.image);
const zh = await imagesFor([...new Set(need.map((s) => s.wikiTitle))], "zh");
const needEn = need.filter((s) => !zh.get(s.wikiTitle) && s.wikiTitleEn);
const en = needEn.length ? await imagesFor([...new Set(needEn.map((s) => s.wikiTitleEn!))], "en") : new Map();
for (const s of seeds) {
  const prevImg = previous[s.id]?.image ? { ...previous[s.id].image, credit: stripHtml(previous[s.id].image.credit) } : null;
  out[s.id].image = prevImg ?? zh.get(s.wikiTitle) ?? (s.wikiTitleEn ? en.get(s.wikiTitleEn) : null) ?? null;
  const { location, image } = out[s.id];
  console.log(s.id, location ? `${location.lat},${location.lng}` : "NO LOCATION", "|", image ? `${image.license} by ${image.credit}` : "NO IMAGE");
}
await writeFile("data/enrichment.json", JSON.stringify(out, null, 2) + "\n");
console.log("wrote data/enrichment.json");
