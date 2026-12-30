/**
 * 探索頁的篩選與排序（純函式，可在 Node 測試）
 */
import { englishLabel } from "../core/i18n.js";
import { SEASONS, budgetRank, cityKey, continentOf, placeOf, regionOf } from "../../../shared/taxonomy.js";

export const DAY_BUCKETS = [
  { id: "short", label: "1–2 天", min: 1, max: 2 },
  { id: "mid", label: "3–5 天", min: 3, max: 5 },
  { id: "long", label: "6 天以上", min: 6, max: 30 },
];

export const SORTS = [
  { id: "recommended", label: "推薦排序" },
  { id: "budget-asc", label: "預算：低到高" },
  { id: "budget-desc", label: "預算：高到低" },
  { id: "days-asc", label: "建議天數：少到多" },
  { id: "name", label: "名稱" },
];

const LIST_KEYS = ["continents", "regions", "countries", "cities", "seasons", "categories", "budgets", "days", "audiences", "tags"];

export function emptyFilters() {
  return { q: "", continents: [], regions: [], countries: [], cities: [], seasons: [], month: "", categories: [], budgets: [], days: [], audiences: [], tags: [], sort: "recommended" };
}

export function filtersFromQuery(query = {}) {
  const f = emptyFilters();
  f.q = (query.q ?? "").slice(0, 60);
  f.month = query.month && /^\d{1,2}$/.test(query.month) ? query.month : "";
  f.sort = SORTS.some((s) => s.id === query.sort) ? query.sort : "recommended";
  for (const k of LIST_KEYS) f[k] = query[k] ? String(query[k]).split(",").filter(Boolean) : [];
  f.cities = [...new Set(f.cities.map(cityKey))];
  return f;
}

export function filtersToQuery(f) {
  const q = {};
  if (f.q) q.q = f.q;
  if (f.month) q.month = f.month;
  if (f.sort && f.sort !== "recommended") q.sort = f.sort;
  for (const k of LIST_KEYS) if (f[k].length) q[k] = f[k].join(",");
  return q;
}

export function activeCount(f) {
  return LIST_KEYS.reduce((n, k) => n + f[k].length, 0) + (f.q ? 1 : 0) + (f.month ? 1 : 0);
}

const any = (selected, test) => selected.length === 0 || selected.some(test);

/** 單一景點是否符合篩選條件；skip 可略過某一類（用來計算 facet 數量） */
export function matches(d, f, skip = null) {
  if (skip !== "q" && f.q) {
    const place = placeOf(d.country);
    const hay = [d.name, d.country, d.city, place.continent?.label, place.region?.label, d.description, d.bestSeason, ...(d.tags ?? []), ...(d.foods ?? []), ...(d.tips ?? [])].flatMap((v) => [v, englishLabel(v)]).join(" ").toLowerCase();
    const terms = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.every((t) => hay.includes(t))) return false;
  }
  if (skip !== "continents" && !any(f.continents, (c) => continentOf(d.country) === c)) return false;
  if (skip !== "regions" && !any(f.regions, (r) => regionOf(d.country) === r)) return false;
  if (skip !== "countries" && !any(f.countries, (c) => d.country === c)) return false;
  if (skip !== "cities" && !any(f.cities, (c) => cityKey(d.city) === cityKey(c))) return false;
  if (skip !== "seasons" && !any(f.seasons, (s) => (SEASONS.find((x) => x.id === s)?.months ?? []).some((m) => d.months?.includes(m)))) return false;
  if (skip !== "month" && f.month && !d.months?.includes(Number(f.month))) return false;
  if (skip !== "categories" && !any(f.categories, (c) => d.categories?.includes(c))) return false;
  if (skip !== "budgets" && !any(f.budgets, (b) => d.budget === b)) return false;
  if (skip !== "days" && !any(f.days, (id) => {
    const b = DAY_BUCKETS.find((x) => x.id === id);
    return Boolean(b && d.days && d.days.min <= b.max && b.min <= d.days.max);
  })) return false;
  if (skip !== "audiences" && !any(f.audiences, (a) => d.audiences?.includes(a))) return false;
  if (skip !== "tags" && !any(f.tags, (t) => d.tags?.includes(t))) return false;
  return true;
}

export const applyFilters = (dests, f) => dests.filter((d) => matches(d, f));

/** 某一類篩選的各選項數量（考慮其他已選條件） */
export function facetCounts(dests, f, key, valuesOf) {
  const counts = new Map();
  for (const d of dests) {
    if (!matches(d, f, key)) continue;
    for (const v of valuesOf(d)) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

/**
 * @param {any[]} list
 * @param {string} sort
 * @param {(d: any) => number} [scoreFn] 推薦排序用的分數
 */
export function sortDests(list, sort, scoreFn = () => 0) {
  const arr = [...list];
  const byName = (a, b) => a.name.localeCompare(b.name, "zh-Hant");
  switch (sort) {
    case "budget-asc":
      return arr.sort((a, b) => budgetRank(a.budget) - budgetRank(b.budget) || byName(a, b));
    case "budget-desc":
      return arr.sort((a, b) => budgetRank(b.budget) - budgetRank(a.budget) || byName(a, b));
    case "days-asc":
      return arr.sort((a, b) => (a.days?.min ?? 99) - (b.days?.min ?? 99) || byName(a, b));
    case "name":
      return arr.sort(byName);
    default:
      return arr.sort((a, b) => scoreFn(b) - scoreFn(a) || byName(a, b));
  }
}
