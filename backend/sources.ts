/**
 * 可信資料來源（座標、照片）的查詢工具，給 enrich 腳本與管理後台共用。
 *  - 座標：OpenStreetMap Nominatim（每秒最多 1 次請求，附 User-Agent）
 *  - 照片：維基百科條目代表圖，取自 Wikimedia Commons，記錄作者與授權
 */
const UA = "travel-rag-demo/1.0 (educational project)";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function getJson(url: string, tries = 4, signal?: AbortSignal): Promise<any> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { signal, headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" } });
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
export const stripHtml = (s = "") => {
  const t = decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  const m = t.match(/^(.+?)\s*\1$/);
  return m ? m[1] : t;
};

/** Nominatim 請求間隔至少 1.1 秒（多個請求同時進來時依序執行） */
let nominatimQueue: Promise<unknown> = Promise.resolve();
let lastNominatim = 0;
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = nominatimQueue.then(async () => {
    const wait = lastNominatim + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastNominatim = Date.now();
    return fn();
  });
  nominatimQueue = run.catch(() => {});
  return run;
}

export interface SourcedLocation {
  lat: number;
  lng: number;
  displayName: string;
  source: string;
  sourceUrl: string;
}
export interface SourcedImage {
  location?: { lat: number; lng: number };
  url: string;
  credit: string;
  license: string;
  sourceUrl: string;
}

export async function geocodeStrict(q: string): Promise<SourcedLocation | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=zh-TW&q=${encodeURIComponent(q)}`;
  const [hit] = await throttled(() => getJson(url));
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
export async function wikiImages(titles: string[], lang = "zh", thumbnails = false, knownFiles: Record<string, string> = {}): Promise<Map<string, SourcedImage | null>> {
  const signal = thumbnails ? AbortSignal.timeout(9000) : undefined;
  const query = (url: string) => getJson(url, thumbnails ? 0 : 4, signal);
  // knownFiles：已指定 Commons 檔名的標題（料理示意圖），不必查條目
  const known = titles.filter((t) => Object.hasOwn(knownFiles, t));
  const lookups = titles.filter((t) => !known.includes(t));
  const page = !lookups.length ? {} : await query(
    `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&converttitles=1&prop=pageimages${thumbnails ? "%7Cpageprops%7Ccoordinates&ppprop=disambiguation" : ""}&piprop=name&pilicense=free&titles=${encodeURIComponent(lookups.join("|"))}`,
  );
  // 標題可能經過正規化或重新導向，建立「原始標題 → 最終標題」對照
  const alias = new Map<string, string>();
  for (const n of [...(page.query?.normalized ?? []), ...(page.query?.converted ?? []), ...(page.query?.redirects ?? [])]) alias.set(n.from, n.to);
  const resolve = (t: string) => { let x = t; for (let i = 0; i < alias.size && alias.has(x); i++) x = alias.get(x)!; return x; };
  const fileByTitle = new Map<string, string>();
  const locations = new Map<string, { lat: number; lng: number }>();
  for (const p of Object.values<any>(page.query?.pages ?? {})) {
    if (!p.pageimage) continue;
    if (thumbnails && (p.pageprops?.disambiguation != null || !/\.(jpe?g|webp)$/i.test(p.pageimage))) continue;
    fileByTitle.set(p.title, p.pageimage);
    const point = p.coordinates?.[0];
    if (thumbnails && point) locations.set(p.title, { lat: point.lat, lng: point.lon });
  }

  for (const t of known) fileByTitle.set(t, knownFiles[t]);

  const files = [...new Set(fileByTitle.values())];
  const infoByFile = new Map<string, any>();
  if (files.length) {
    if (lookups.length) await sleep(1000);
    const info = await query(
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=${thumbnails ? 250 : 1280}&titles=${encodeURIComponent(files.map((f) => "File:" + f).join("|"))}`,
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
  const result = new Map<string, SourcedImage | null>();
  for (const t of titles) {
    const file = fileByTitle.get(known.includes(t) ? t : resolve(t));
    const img = file ? infoByFile.get(file) ?? infoByFile.get(file.replace(/_/g, " ")) : null;
    const location = locations.get(resolve(t));
    result.set(t, img && location ? { ...img, location } : img ?? null);
  }
  return result;
}

/**
 * 座標反查所在城市／縣市（Nominatim reverse，zoom 8 約為縣市層級；偏好正體中文名稱）。
 * 例如 臺北市、花蓮縣、京都府、巴黎。
 */
export async function reverseCity(lat: number, lng: number): Promise<{ city: string; displayName: string } | null> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=8&accept-language=${encodeURIComponent("zh-Hant,zh-TW,zh")}&lat=${lat}&lon=${lng}`;
  const hit = await throttled(() => getJson(url));
  const a = hit?.address;
  if (!a) return null;
  const pick = (v?: string) => (v ? v.split(";").pop()!.trim() : "");
  const city = pick(a.city) || pick(a.county) || pick(a.province) || pick(a.state) || pick(hit.name);
  return city ? { city, displayName: String(hit.display_name ?? city) } : null;
}
