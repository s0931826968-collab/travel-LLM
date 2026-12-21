/** 景點資料結構（獨立成檔，讓靜態建置腳本不需要載入 Firebase） */
import { z } from "zod";

export const DestinationSchema = z.object({
  name: z.string().min(1),
  country: z.string().min(1),
  city: z.string().min(1),
  tags: z.array(z.string()).default([]),
  bestSeason: z.string().default(""),
  budget: z.string().default(""),
  description: z.string().min(1),
  tips: z.array(z.string()).default([]),
  // ---- v2 欄位（皆為選填，舊資料缺少時使用預設值） ----
  /** 適合前往的月份 1–12 */
  months: z.array(z.number().int().min(1).max(12)).default([]),
  /** 建議停留天數 */
  days: z.object({ min: z.number().int().min(1), max: z.number().int().min(1) }).nullable().default(null),
  /** 適合族群 id，見 shared/taxonomy.js */
  audiences: z.array(z.string()).default([]),
  /** 旅遊主題 id，見 shared/taxonomy.js */
  categories: z.array(z.string()).default([]),
  /** 必吃美食（僅收錄資料中明確提到的） */
  foods: z.array(z.string()).default([]),
  /** 座標，來源必須是可信的地理資料（例如 OpenStreetMap） */
  location: z
    .object({
      lat: z.number(),
      lng: z.number(),
      displayName: z.string().optional(),
      source: z.string(),
      sourceUrl: z.string().optional(),
    })
    .nullable()
    .default(null),
  /** 代表照片，需記錄作者與授權 */
  image: z
    .object({ url: z.string(), credit: z.string(), license: z.string(), sourceUrl: z.string() })
    .nullable()
    .default(null),
  // ---- v4 欄位：首頁精選（由管理後台設定） ----
  /** 是否放在首頁「精選目的地」 */
  featured: z.boolean().default(false),
  /** 精選排序，數字小的在前 */
  featuredOrder: z.number().int().nullable().default(null),
});
export type Destination = z.infer<typeof DestinationSchema>;

export type PublicDestination = Destination & { id: string };
