// 前後端共用的分類定義（前端由 /shared/taxonomy.js 載入，後端直接 import）

/** 旅遊主題（icon 為 Lucide 圖示名稱） */
export const CATEGORIES = [
  { id: "island", label: "海島度假", icon: "palmtree" },
  { id: "nature", label: "自然風景", icon: "mountain" },
  { id: "culture", label: "歷史文化", icon: "landmark" },
  { id: "food", label: "美食探索", icon: "utensils" },
  { id: "shopping", label: "購物旅行", icon: "shopping-bag" },
  { id: "onsen", label: "溫泉放鬆", icon: "waves" },
  { id: "family", label: "親子旅遊", icon: "baby" },
  { id: "snow", label: "滑雪賞雪", icon: "snowflake" },
  { id: "flowers", label: "賞花賞楓", icon: "flower-2" },
  { id: "adventure", label: "戶外冒險", icon: "tent" },
  { id: "city", label: "城市漫遊", icon: "building-2" },
];

/** 適合族群 */
export const AUDIENCES = [
  { id: "solo", label: "獨自旅行" },
  { id: "couple", label: "情侶" },
  { id: "friends", label: "朋友" },
  { id: "family", label: "家庭親子" },
];

/** 預算等級（資料庫中的文字 → 排序用數值） */
export const BUDGET_LEVELS = [
  { id: "低", label: "經濟實惠", rank: 1 },
  { id: "中", label: "中等", rank: 2 },
  { id: "中高", label: "中高", rank: 3 },
  { id: "高", label: "較高", rank: 4 },
];

export const SEASONS = [
  { id: "spring", label: "春季", months: [3, 4, 5], themes: "賞櫻・花海・踏青" },
  { id: "summer", label: "夏季", months: [6, 7, 8], themes: "海島・浮潛・避暑" },
  { id: "autumn", label: "秋季", months: [9, 10, 11], themes: "賞楓・健行・美食" },
  { id: "winter", label: "冬季", months: [12, 1, 2], themes: "滑雪・溫泉・雪景" },
];

export const labelOf = (list, id) => list.find((x) => x.id === id)?.label ?? id;
export const budgetRank = (b) => BUDGET_LEVELS.find((x) => x.id === b)?.rank ?? 0;
export const seasonOfMonth = (m) => SEASONS.find((s) => s.months.includes(m));

/** 洲別與區域（國家 → 區域 → 洲） */
export const CONTINENTS = [
  {
    id: "asia",
    label: "亞洲",
    icon: "sunrise",
    regions: [
      { id: "east-asia", label: "東亞", countries: ["台灣", "日本", "韓國", "中國"] },
      { id: "southeast-asia", label: "東南亞", countries: ["泰國", "越南", "新加坡", "馬來西亞"] },
    ],
  },
  {
    id: "europe",
    label: "歐洲",
    icon: "castle",
    regions: [
      { id: "western-europe", label: "西歐", countries: ["法國", "英國"] },
      { id: "central-europe", label: "中歐", countries: ["德國", "瑞士"] },
      { id: "southern-europe", label: "南歐", countries: ["義大利", "西班牙", "葡萄牙"] },
      { id: "northern-europe", label: "北歐", countries: ["芬蘭", "挪威"] },
    ],
  },
  {
    id: "americas",
    label: "美洲",
    icon: "mountain-snow",
    regions: [{ id: "north-america", label: "北美洲", countries: ["美國", "加拿大", "墨西哥"] }],
  },
];

export const REGIONS = CONTINENTS.flatMap((c) => c.regions.map((r) => ({ ...r, continent: c.id })));

/** 由國家名稱找出所屬區域與洲；未收錄的國家回傳 null */
export function placeOf(country) {
  const region = REGIONS.find((r) => r.countries.includes(country));
  if (!region) return { continent: null, region: null };
  return { continent: CONTINENTS.find((c) => c.id === region.continent), region };
}
export const continentOf = (country) => placeOf(country).continent?.id ?? null;
export const regionOf = (country) => placeOf(country).region?.id ?? null;
