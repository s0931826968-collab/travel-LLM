import { locale, translateUi } from "../core/i18n.js";
const twd = new Intl.NumberFormat(locale, { style: "currency", currency: "TWD", maximumFractionDigits: 0 });
export const money = (n) => (n == null || Number.isNaN(n) ? "—" : twd.format(n));

export const minutes = (m) => {
  if (m == null) return null;
  if (m < 60) return translateUi("@0@ 分鐘", [m]);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? translateUi("@0@ 小時 @1@ 分", [h, r]) : translateUi("@0@ 小時", [h]);
};

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
/** "2026-12-24" → Date（本地時區） */
export const parseDate = (s) => {
  if (!s) return null;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const toISODate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const addDays = (s, n) => {
  const d = parseDate(s);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return toISODate(d);
};
export const shortDate = (s) => {
  const d = parseDate(s);
  return d ? (locale === "en" ? new Intl.DateTimeFormat("en", { month: "short", day: "numeric", weekday: "short" }).format(d) : `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`) : "";
};
export const longDate = (s) => {
  const d = parseDate(s);
  return d ? (locale === "en" ? new Intl.DateTimeFormat("en", { year: "numeric", month: "long", day: "numeric" }).format(d) : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`) : "";
};

/** 距離出發天數：正數=還有幾天，0=今天，負數=已出發 */
export const daysUntil = (s) => {
  const d = parseDate(s);
  if (!d) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((d - today) / 86400000);
};

export const countdownText = (startDate, duration = 1) => {
  const n = daysUntil(startDate);
  if (n == null) return translateUi("尚未設定出發日期");
  if (n > 0) return translateUi("距離出發還有 @0@ 天", [n]);
  if (n === 0) return translateUi("今天出發！");
  if (-n < duration) return translateUi("旅程進行中（第 @0@ 天）", [-n + 1]);
  return translateUi("旅程已結束");
};

export const daysRange = (days) => (days ? (days.min === days.max ? translateUi("@0@ 天", [days.min]) : translateUi("@0@–@1@ 天", [days.min, days.max])) : null);

/** 兩點直線距離（公里） */
export function haversineKm(a, b) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
