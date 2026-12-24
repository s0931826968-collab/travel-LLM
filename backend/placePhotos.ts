/**
 * 行程照片：批次查維基的縮圖，結果快取在記憶體。
 * 維基限制每分鐘的查詢次數，而同一份行程會一直被打開（重新整理、分享給朋友），快取後不必每次都查。
 */
import { DISHES } from "../shared/dishes.js";
import { wikiImages, type SourcedImage } from "./sources.js";

const TTL_MS = 24 * 3600_000;
const MAX_ENTRIES = 2000;
const cache = new Map<string, { photo: SourcedImage | null; expires: number }>();

/** 地點或料理名稱 → 縮圖與授權；找不到照片是 null。查詢失敗會丟出錯誤，而且不快取 */
export async function placePhotos(names: string[], lookup = wikiImages): Promise<Record<string, SourcedImage | null>> {
  const now = Date.now();
  const out: Record<string, SourcedImage | null> = {};
  const missing: string[] = [];
  for (const name of names) {
    const hit = cache.get(name);
    if (hit && hit.expires > now) out[name] = hit.photo;
    else missing.push(name);
  }
  if (missing.length) {
    const found = await lookup(missing, "zh", true, DISHES);
    for (const name of missing) {
      out[name] = found.get(name) ?? null;
      cache.delete(name); // 重新放到最後面，滿了就從最舊的開始刪
      cache.set(name, { photo: out[name], expires: now + TTL_MS });
    }
    for (const oldest of cache.keys()) {
      if (cache.size <= MAX_ENTRIES) break;
      cache.delete(oldest);
    }
  }
  return out;
}
