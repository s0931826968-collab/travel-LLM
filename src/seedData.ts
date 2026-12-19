import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DestinationSchema, type Destination } from "./rag.js";

/** 讀取 data/destinations.json，並合併 data/enrichment.json 的座標與照片 */
export async function loadSeedData(): Promise<(Destination & { id: string })[]> {
  const raw = JSON.parse(await readFile("data/destinations.json", "utf-8"));
  let enrichment: Record<string, { location?: unknown; image?: unknown }> = {};
  try {
    enrichment = JSON.parse(await readFile("data/enrichment.json", "utf-8"));
  } catch {
    // 尚未執行 npm run enrich 時，座標與照片留空
  }
  const items = z.array(z.object({ id: z.string() }).passthrough()).parse(raw);
  return items.map(({ id, ...rest }) => ({
    id,
    ...DestinationSchema.parse({
      ...rest,
      location: enrichment[id]?.location ?? null,
      image: enrichment[id]?.image ?? null,
    }),
  }));
}
