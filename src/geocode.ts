import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";

const log = childLogger("geocode");

/**
 * 地理編碼：用 OpenStreetMap Nominatim 把地點名稱轉成座標。
 *  - 遵守 Nominatim 使用政策：每秒最多 1 次請求、附上 User-Agent、結果快取
 *  - 快取存在 Firestore 的 geocache 集合，同一地點只查一次
 *  - 以目的地座標為中心限制搜尋範圍，避免查到同名但在別國的地點
 */
const UA = "travel-rag-demo/1.0 (educational project)";
const MIN_INTERVAL_MS = 1100;
const cache = () => db.collection("geocache");

export interface GeoResult {
  lat: number;
  lng: number;
  displayName: string;
  source: string;
}

let queue: Promise<unknown> = Promise.resolve();
let last = 0;

/** 依序執行，確保兩次 Nominatim 請求間隔至少 1.1 秒 */
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = last + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      last = Date.now();
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

export async function geocode(query: string, near?: { lat: number; lng: number }): Promise<GeoResult | null> {
  const q = query.trim().slice(0, 120);
  if (!q) return null;
  const area = near ? `${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : "any";
  const key = createHash("sha1").update(`${q}|${area}`).digest("hex");

  const cached = await cache().doc(key).get();
  if (cached.exists) {
    const c = cached.data()!;
    return c.result ?? null;
  }

  const params = new URLSearchParams({ q, format: "jsonv2", limit: "1", "accept-language": "zh-TW" });
  if (near) {
    const d = 0.8; // 約 ±80km
    params.set("viewbox", `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
    params.set("bounded", "1");
  }

  const result = await throttled(async () => {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Nominatim ${res.status}`);
    const [hit] = (await res.json()) as any[];
    if (!hit) return null;
    return {
      lat: Number(Number(hit.lat).toFixed(5)),
      lng: Number(Number(hit.lon).toFixed(5)),
      displayName: String(hit.display_name),
      source: "OpenStreetMap Nominatim",
    } satisfies GeoResult;
  });

  await cache().doc(key).set({ query: q, area, result, createdAt: FieldValue.serverTimestamp() });
  log.info({ q, area, found: Boolean(result) }, "Geocoded");
  return result;
}
