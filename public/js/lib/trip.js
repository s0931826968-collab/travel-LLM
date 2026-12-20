/** 行程資料的共用工具（資料結構與後端 src/plan.ts 的 PlanSchema 相同） */
import { uid } from "./uid.js";

export const KIND = {
  sight: { label: "景點", icon: "camera" },
  food: { label: "餐廳", icon: "utensils" },
  hotel: { label: "住宿", icon: "bed" },
  shopping: { label: "購物", icon: "shopping-bag" },
  transport: { label: "交通", icon: "train" },
  other: { label: "其他", icon: "map-pin" },
};

/** 每天在地圖與時間軸上的顏色（對應 tokens.css 的 --day-N） */
export const DAY_COLORS = ["#0f766e", "#c2410c", "#0369a1", "#7e22ce", "#be123c", "#4d7c0f", "#a16207", "#334155"];
export const dayColor = (day) => DAY_COLORS[(day - 1) % DAY_COLORS.length];

export function newActivity(partial = {}) {
  return {
    id: uid("a"),
    placeId: null,
    kind: "sight",
    time: null,
    name: "",
    description: "",
    durationMinutes: 60,
    estimatedCost: null,
    transport: null,
    transportMinutes: null,
    latitude: null,
    longitude: null,
    geoSource: null,
    imageUrl: null,
    note: "",
    ...partial,
  };
}

/** 資料庫景點 → 行程活動（座標與圖片來自資料庫） */
export function activityFromDestination(d) {
  return newActivity({
    placeId: d.id,
    name: d.name,
    description: d.description.slice(0, 80) + (d.description.length > 80 ? "…" : ""),
    durationMinutes: null,
    latitude: d.location?.lat ?? null,
    longitude: d.location?.lng ?? null,
    geoSource: d.location ? `資料庫：${d.location.source}` : null,
    imageUrl: d.image?.url ?? null,
  });
}

export function emptyPlan({ destination = "我的旅程", destinationId = null, days = 3, travelers = 2, startDate = null } = {}) {
  return {
    destination,
    destinationId,
    duration: days,
    travelers,
    startDate,
    currency: "TWD",
    estimatedBudget: null,
    summary: "",
    tips: [],
    days: Array.from({ length: days }, (_, i) => ({ day: i + 1, title: "", activities: [] })),
  };
}

export const allActivities = (plan) => (plan?.days ?? []).flatMap((d) => d.activities.map((a) => ({ ...a, day: d.day })));
export const activityCount = (plan) => allActivities(plan).length;

/** 重新編號天數並同步 duration */
export function normalizeDays(plan) {
  plan.days.forEach((d, i) => (d.day = i + 1));
  plan.duration = plan.days.length;
  return plan;
}

/** AI 估算費用：每人費用 × 人數，依類別加總 */
export function estimateByCategory(plan, travelers = 1) {
  const map = { sight: "tickets", food: "food", hotel: "lodging", shopping: "shopping", transport: "transport", other: "other" };
  const out = {};
  let total = 0;
  let unknown = 0;
  for (const a of allActivities(plan)) {
    if (a.estimatedCost == null) {
      unknown++;
      continue;
    }
    const cat = map[a.kind] ?? "other";
    const v = a.estimatedCost * (a.kind === "hotel" ? Math.ceil(travelers / 2) : travelers);
    out[cat] = (out[cat] ?? 0) + v;
    total += v;
  }
  return { byCategory: out, total, unknown };
}

/**
 * 預估總花費 = 行程地點的 AI 估算（每人費用 × 人數）
 *            + 已記錄的實際支出中，行程估算沒有涵蓋的分類（例如機票、行程裡沒有住宿項目時的住宿）。
 * 同一分類兩邊都有時只算估算，避免重複計算。
 */
export function projectTrip(plan, travelers = 1, expenses = []) {
  const est = plan ? estimateByCategory(plan, travelers) : { byCategory: {}, total: 0, unknown: 0 };
  const added = {};
  for (const e of expenses) if (!est.byCategory[e.category]) added[e.category] = (added[e.category] ?? 0) + e.amount;
  const addedTotal = Object.values(added).reduce((x, y) => x + y, 0);
  const hasHotel = allActivities(plan).some((a) => a.kind === "hotel" && a.estimatedCost != null);
  return { ...est, added, addedTotal, hasHotel, total: est.total + addedTotal, itemized: est.total };
}

export const BUDGET_CATEGORIES = [
  { id: "flight", label: "機票", color: "#0369a1" },
  { id: "lodging", label: "住宿", color: "#7e22ce" },
  { id: "food", label: "餐飲", color: "#c2410c" },
  { id: "transport", label: "交通", color: "#0f766e" },
  { id: "tickets", label: "景點門票", color: "#be123c" },
  { id: "shopping", label: "購物", color: "#a16207" },
  { id: "other", label: "其他", color: "#475569" },
];
