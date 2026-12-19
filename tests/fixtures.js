/** 測試用的最小景點資料（只用來測試邏輯，不寫入資料庫） */
export const DESTS = [
  { id: "a", name: "沖繩", country: "日本", city: "那霸", description: "海島度假", bestSeason: "夏季", tags: ["海灘"], budget: "中", months: [5, 6, 7, 8, 9], days: { min: 3, max: 5 }, audiences: ["family", "couple"], categories: ["island", "family"] },
  { id: "b", name: "京都", country: "日本", city: "京都", description: "古寺與楓葉", bestSeason: "秋季", tags: ["寺廟"], budget: "中高", months: [3, 4, 10, 11], days: { min: 3, max: 4 }, audiences: ["couple", "solo"], categories: ["culture", "food"] },
  { id: "c", name: "台南", country: "台灣", city: "台南", description: "小吃之都", bestSeason: "冬季", tags: ["小吃"], budget: "低", months: [11, 12, 1, 2], days: { min: 1, max: 2 }, audiences: ["friends", "solo"], categories: ["food", "culture"] },
];
