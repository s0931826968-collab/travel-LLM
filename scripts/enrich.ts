/**
 * 為 Firestore 中的景點補上「可信來源」的座標與照片（直接讀寫資料庫）。
 *  - 座標：OpenStreetMap Nominatim（遵守 1 秒 1 次的使用限制），查詢字串為 lookup.geoQuery
 *  - 照片：維基百科條目的代表圖（先查中文 lookup.wikiTitle，找不到再查英文 lookup.wikiTitleEn），
 *          取自 Wikimedia Commons，並記錄作者與授權
 *  - 已經有座標或照片的景點不會重新查詢；加 --force 全部重新查詢
 * 用法：npm run enrich        （完成後可執行 npm run export 更新 JSON 備份）
 */
import { FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS } from "../backend/config.js";
import { db } from "../backend/firebase.js";
import { geocodeStrict as geocode, sleep, wikiImages } from "../backend/sources.js";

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
