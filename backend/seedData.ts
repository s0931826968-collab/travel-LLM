import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DestinationSchema, cleanLookup, type Destination, type Lookup } from "./rag.js";

export const DATA_FILE = "data/destinations.json";

export interface SeedItem {
  id: string;
  dest: Destination;
  lookup: Lookup;
}

/**
 * 讀取景點 JSON 檔（由 npm run export 從 Firestore 匯出的備份，或第一次建立資料庫用的初始資料）。
 * 座標與照片寫在每筆資料中；舊格式則從 data/enrichment.json 補上。
 */
export async function loadSeedData(file = DATA_FILE): Promise<SeedItem[]> {
  const raw = JSON.parse(await readFile(file, "utf-8"));
  let legacy: Record<string, { location?: unknown; image?: unknown }> = {};
  if (existsSync("data/enrichment.json")) legacy = JSON.parse(await readFile("data/enrichment.json", "utf-8"));
  const items = z.array(z.object({ id: z.string() }).passthrough()).parse(raw);
  return items.map(({ id, lookup, geoQuery, wikiTitle, wikiTitleEn, ...rest }: Record<string, any>) => ({
    id,
    dest: DestinationSchema.parse({
      ...rest,
      location: rest.location ?? legacy[id]?.location ?? null,
      image: rest.image ?? legacy[id]?.image ?? null,
    }),
    lookup: cleanLookup(lookup && Object.keys(lookup).length ? lookup : { geoQuery, wikiTitle, wikiTitleEn }),
  }));
}
