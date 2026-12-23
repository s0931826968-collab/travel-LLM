/** 行程資料的共用工具（資料結構與後端 backend/plan.ts 的 PlanSchema 相同） */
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
    dish: null,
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
 * 預估總花費 = 已記錄的實際支出（全部）＋ 還沒記錄實際金額的分類的 AI 估算。
 * 某個分類只要記錄過實際支出（例如餐飲），就改用實際金額，不再加上該分類的估算，避免重複計算。
 * 因此永遠成立：total = actual + remainingTotal。
 */
export function projectTrip(plan, travelers = 1, expenses = []) {
  const est = plan ? estimateByCategory(plan, travelers) : { byCategory: {}, total: 0, unknown: 0 };
  const actualByCategory = {};
  for (const e of expenses) actualByCategory[e.category] = (actualByCategory[e.category] ?? 0) + e.amount;
  const actual = Object.values(actualByCategory).reduce((x, y) => x + y, 0);
  const remaining = {};
  const replaced = [];
  for (const [cat, v] of Object.entries(est.byCategory)) {
    if (actualByCategory[cat] != null) replaced.push(cat);
    else remaining[cat] = v;
  }
  const remainingTotal = Object.values(remaining).reduce((x, y) => x + y, 0);
  const hasHotel = allActivities(plan).some((a) => a.kind === "hotel" && a.estimatedCost != null);
  return { byCategory: est.byCategory, unknown: est.unknown, itemized: est.total, actualByCategory, actual, remaining, remainingTotal, replaced, hasHotel, total: actual + remainingTotal };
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

const norm = (s) => s.replace(/[\s・·（）()「」]/g, "").toLowerCase();
/** 活動就是資料庫的這個景點時才用它的照片；「京都車站」不能用「京都」的代表照（規則同 backend/plan.ts 的 isSamePlace） */
export const isSamePlace = (name, place) =>
  [place.name, ...place.name.split(/[（）()・]/)].map(norm).some((p) => p.length >= 2 && p === norm(name));
