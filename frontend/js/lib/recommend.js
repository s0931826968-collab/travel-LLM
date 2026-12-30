/**
 * 推薦邏輯（純函式，瀏覽器與 Node 測試共用）。
 * 推薦只根據資料庫欄位與使用者自己的行為計分，並列出可解釋的推薦原因，不使用任何虛構的人氣數據。
 */
// 路徑說明：瀏覽器中 /js/lib/../../../shared → /shared；Node 中則指向專案根目錄的 shared/
import { locale, translateMessage } from "../core/i18n.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, labelOf } from "../../../shared/taxonomy.js";

export const isGoodMonth = (d, month) => Array.isArray(d.months) && d.months.includes(month);

const overlaps = (a, b) => a.min <= b.max && b.min <= a.max;

/** 當季推薦：適合本月出發的景點，季節性越強（適合月份越少）越前面 */
export function seasonalPicks(dests, month) {
  return dests
    .filter((d) => isGoodMonth(d, month))
    .sort((a, b) => (b.image ? 1 : 0) - (a.image ? 1 : 0) || a.months.length - b.months.length || a.name.localeCompare(b.name, "zh-Hant"));
}

/* ------------------------------------------------------------------ */
/* 旅遊偏好測驗                                                         */
/* ------------------------------------------------------------------ */
export const QUIZ = {
  styles: [
    { id: "relax", label: "放鬆度假", icon: "palmtree", categories: ["island", "onsen"] },
    { id: "food", label: "美食探索", icon: "utensils", categories: ["food"] },
    { id: "nature", label: "自然景觀", icon: "mountain", categories: ["nature", "flowers"] },
    { id: "culture", label: "歷史文化", icon: "landmark", categories: ["culture"] },
    { id: "shopping", label: "購物娛樂", icon: "shopping-bag", categories: ["shopping", "city"] },
    { id: "adventure", label: "戶外冒險", icon: "tent", categories: ["adventure", "snow"] },
  ],
  budgets: [
    { id: "lt10k", label: "1 萬以下", levels: ["低"], value: 10000 },
    { id: "10to30k", label: "1～3 萬", levels: ["低", "中"], value: 30000 },
    { id: "30to50k", label: "3～5 萬", levels: ["中", "中高"], value: 50000 },
    { id: "gt50k", label: "5 萬以上", levels: ["中", "中高", "高"], value: 80000 },
  ],
  days: [
    { id: "d1", label: "1～2 天", min: 1, max: 2, value: 2 },
    { id: "d3", label: "3～5 天", min: 3, max: 5, value: 4 },
    { id: "d6", label: "6～10 天", min: 6, max: 10, value: 7 },
    { id: "d10", label: "10 天以上", min: 10, max: 30, value: 10 },
  ],
  companions: [
    { id: "solo", label: "獨自旅行", icon: "user", audience: "solo", travelers: 1 },
    { id: "couple", label: "情侶", icon: "heart", audience: "couple", travelers: 2 },
    { id: "friends", label: "朋友", icon: "users", audience: "friends", travelers: 4 },
    { id: "family", label: "家庭", icon: "home", audience: "family", travelers: 4 },
    { id: "kids", label: "親子", icon: "baby", audience: "family", travelers: 3, extraCategory: "family" },
  ],
};

const find = (list, id) => list.find((x) => x.id === id);

/**
 * 依測驗答案推薦
 * @param {any[]} dests
 * @param {{styles?: string[], budget?: string, days?: string, companion?: string, month?: number}} answers
 */
export function quizRecommend(dests, answers, limit = 3, language = locale) {
  const t = (message, args) => translateMessage(language, message, args);
  const styles = (answers.styles ?? []).map((s) => find(QUIZ.styles, s)).filter(Boolean);
  const budget = find(QUIZ.budgets, answers.budget);
  const days = find(QUIZ.days, answers.days);
  const comp = find(QUIZ.companions, answers.companion);
  const wantedCats = new Set(styles.flatMap((s) => s.categories));
  if (comp?.extraCategory) wantedCats.add(comp.extraCategory);

  const scored = dests.map((d) => {
    let score = 0;
    const matches = [];
    const reasons = [];
    const catHits = (d.categories ?? []).filter((c) => wantedCats.has(c));
    if (catHits.length) {
      score += catHits.length * 3;
      const labels = catHits.map((c) => t(labelOf(CATEGORIES, c)));
      matches.push(...labels);
      reasons.push(t("主題符合你想要的「@0@」", [labels.join(language === "en" ? ", " : "、")]));
    }
    if (budget && budget.levels.includes(d.budget)) {
      score += 2;
      matches.push(t("預算@0@", [t(budget.label)]));
      reasons.push(t("資料庫標示預算等級為「@0@」，在你的預算範圍內", [t(labelOf(BUDGET_LEVELS, d.budget))]));
    } else if (budget && d.budget) {
      score -= 1;
    }
    if (days && d.days && overlaps(days, d.days)) {
      score += 1.5;
      matches.push(t(days.label));
      reasons.push(t("建議停留 @0@ 天，符合你的天數", [d.days.min === d.days.max ? d.days.min : `${d.days.min}–${d.days.max}`]));
    }
    if (comp && (d.audiences ?? []).includes(comp.audience)) {
      score += 1.5;
      matches.push(t(comp.label));
      reasons.push(t("適合@0@", [t(labelOf(AUDIENCES, comp.audience))]));
    }
    if (answers.month && isGoodMonth(d, answers.month)) {
      score += 2;
      matches.push(t("@0@ 月適合", [answers.month]));
      reasons.push(t("@0@ 月是適合前往的季節（@1@）", [answers.month, t(d.bestSeason || "依資料庫")]));
    } else if (answers.month && d.months?.length) {
      // 資料庫標示不在適合月份（例如雨季、颱風季）時小幅扣分
      score -= 1.5;
    }
    return { dest: d, score, matches, reasons };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.dest.name.localeCompare(b.dest.name, "zh-Hant"))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* 為你推薦                                                             */
/* ------------------------------------------------------------------ */

/**
 * @param {any[]} dests
 * @param {{favorites?: string[], recent?: string[], prefs?: any, month: number}} ctx
 * @returns {{hasSignals: boolean, items: {dest: any, score: number, reasons: string[]}[]}}
 */
export function recommendForUser(dests, ctx, limit = 4, language = locale) {
  const t = (message, args) => translateMessage(language, message, args);
  const favorites = ctx.favorites ?? [];
  const recent = ctx.recent ?? [];
  const prefs = ctx.prefs ?? null;
  const hasSignals = favorites.length > 0 || recent.length > 0 || Boolean(prefs);
  const byId = new Map(dests.map((d) => [d.id, d]));

  // 偏好來源：測驗(權重3) / 收藏(2) / 瀏覽(1)
  const catSource = new Map(); // category -> {weight, from}
  const bump = (cat, weight, from) => {
    const cur = catSource.get(cat);
    if (!cur || cur.weight < weight) catSource.set(cat, { weight, from });
  };
  if (prefs?.styles) for (const s of prefs.styles) for (const c of find(QUIZ.styles, s)?.categories ?? []) bump(c, 3, { type: "pref" });
  for (const id of favorites) for (const c of byId.get(id)?.categories ?? []) bump(c, 2, { type: "fav", name: byId.get(id).name });
  for (const id of recent) for (const c of byId.get(id)?.categories ?? []) bump(c, 1, { type: "recent", name: byId.get(id).name });

  const budget = prefs ? find(QUIZ.budgets, prefs.budget) : null;
  const days = prefs ? find(QUIZ.days, prefs.days) : null;
  const comp = prefs ? find(QUIZ.companions, prefs.companion) : null;

  const items = dests
    .filter((d) => !favorites.includes(d.id))
    .map((d) => {
      let score = 0;
      const reasons = [];
      let bestCat = null;
      for (const c of d.categories ?? []) {
        const src = catSource.get(c);
        if (!src) continue;
        score += src.weight;
        if (!bestCat || src.weight > bestCat.src.weight) bestCat = { c, src };
      }
      if (bestCat) {
        const label = t(labelOf(CATEGORIES, bestCat.c));
        const { src } = bestCat;
        if (src.from.type === "pref") reasons.push(t("符合你喜歡的「@0@」", [label]));
        else if (src.from.type === "fav") reasons.push(t("和你收藏的「@0@」一樣有「@1@」主題", [t(src.from.name), label]));
        else reasons.push(t("你最近看過「@0@」，這裡也有「@1@」", [t(src.from.name), label]));
      }
      if (isGoodMonth(d, ctx.month)) {
        score += 1.5;
        reasons.push(t("適合 @0@ 月出發", [ctx.month]));
      }
      if (budget?.levels.includes(d.budget)) {
        score += 1;
        reasons.push(t("預算等級「@0@」符合你的預算", [t(labelOf(BUDGET_LEVELS, d.budget))]));
      }
      if (days && d.days && overlaps(days, d.days)) {
        score += 0.5;
        reasons.push(t("建議天數符合你想玩的 @0@", [t(days.label)]));
      }
      if (comp && (d.audiences ?? []).includes(comp.audience)) {
        score += 0.5;
        reasons.push(t("適合@0@", [t(labelOf(AUDIENCES, comp.audience))]));
      }
      if (recent.includes(d.id)) score -= 0.5; // 看過的稍微往後
      return { dest: d, score, reasons: reasons.slice(0, 3) };
    })
    .filter((x) => (hasSignals ? x.score > 1 : isGoodMonth(x.dest, ctx.month)))
    .sort((a, b) => b.score - a.score || a.dest.name.localeCompare(b.dest.name, "zh-Hant"))
    .slice(0, limit);
  return { hasSignals, items };
}
