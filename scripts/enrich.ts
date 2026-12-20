/**
 * 為 Firestore 中的景點補上「可信來源」的座標與照片（直接讀寫資料庫）。
 *  - 座標：OpenStreetMap Nominatim（遵守 1 秒 1 次的使用限制），查詢字串為 lookup.geoQuery
 *  - 照片：維基百科條目的代表圖（先查中文 lookup.wikiTitle，找不到再查英文 lookup.wikiTitleEn），
 *          取自 Wikimedia Commons，並記錄作者與授權
 *  - 已經有座標或照片的景點不會重新查詢；加 --force 全部重新查詢
 * 用法：npm run enrich        （完成後可執行 npm run export 更新 JSON 備份）
 */
import { FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS } from "../src/config.js";
import { db } from "../src/firebase.js";

const UA = "travel-rag-demo/1.0 (educational project)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

const force = process.argv.includes("--force");
const col = db.collection(COLLECTIONS.destinations);
const snap = await col.select("name", "lookup", "location", "image").get();
const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as { name: string; lookup?: { geoQuery?: string; wikiTitle?: string; wikiTitleEn?: string }; location?: any; image?: any }) }));

const needLoc = rows.filter((r) => (force || !r.location) && r.lookup?.geoQuery);
const needImg = rows.filter((r) => (force || !r.image) && (r.lookup?.wikiTitle || r.lookup?.wikiTitleEn));
const noLookup = rows.filter((r) => !r.lookup);
if (noLookup.length) console.warn("沒有 lookup 欄位（無法查詢）：", noLookup.map((r) => r.id).join(", "));

const updates = new Map<string, Record<string, unknown>>();
for (const r of needLoc) {
  try {
    const location = await geocode(r.lookup!.geoQuery!);
    if (location) updates.set(r.id, { ...updates.get(r.id), location });
  } catch (e) {
    console.warn("geocode failed", r.id, e);
  }
  await sleep(1100);
}
const zhTitles = needImg.map((r) => r.lookup!.wikiTitle).filter(Boolean) as string[];
const zh = zhTitles.length ? await imagesFor([...new Set(zhTitles)], "zh") : new Map();
const needEn = needImg.filter((r) => !(r.lookup!.wikiTitle && zh.get(r.lookup!.wikiTitle)) && r.lookup!.wikiTitleEn);
const en = needEn.length ? await imagesFor([...new Set(needEn.map((r) => r.lookup!.wikiTitleEn!))], "en") : new Map();
for (const r of needImg) {
  const image = (r.lookup!.wikiTitle && zh.get(r.lookup!.wikiTitle)) || (r.lookup!.wikiTitleEn && en.get(r.lookup!.wikiTitleEn)) || null;
  if (image) updates.set(r.id, { ...updates.get(r.id), image });
}

for (const [id, data] of updates) {
  await col.doc(id).set({ ...data, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  const loc = data.location as { lat: number; lng: number } | undefined;
  const img = data.image as { license: string; credit: string } | undefined;
  console.log(id, loc ? `${loc.lat},${loc.lng}` : "(座標不變)", "|", img ? `${img.license} by ${img.credit}` : "(照片不變)");
}
const missing = rows.filter((r) => !(r.location || updates.get(r.id)?.location) || !(r.image || updates.get(r.id)?.image));
console.log(`更新 ${updates.size} 筆；仍缺座標或照片：${missing.map((r) => r.id).join(", ") || "無"}`);
console.log("完成。可執行 npm run export 更新 JSON 備份。");
setTimeout(() => process.exit(0), 300);
