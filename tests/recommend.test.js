import { test } from "node:test";
import assert from "node:assert/strict";
import { isGoodMonth, quizRecommend, recommendForUser, seasonalPicks } from "../frontend/js/lib/recommend.js";
import { DESTS } from "./fixtures.js";

test("季節推薦只使用資料庫的月份資料", () => {
  assert.equal(isGoodMonth(DESTS[0], 7), true);
  assert.equal(isGoodMonth({ name: "x" }, 7), false);
  assert.deepEqual(seasonalPicks(DESTS, 7).map((d) => d.id), ["a"]);
});

test("偏好測驗：親子＋放鬆＋夏天 → 沖繩第一", () => {
  const r = quizRecommend(DESTS, { styles: ["relax"], budget: "30to50k", days: "d3", companion: "kids", month: 7 });
  assert.equal(r[0].dest.id, "a");
  assert.ok(r[0].reasons.length > 0);
  assert.ok(r.every((x) => x.score > 0));
});

test("偏好測驗：美食＋低預算 → 台南", () => {
  const r = quizRecommend(DESTS, { styles: ["food"], budget: "lt10k", days: "d1", companion: "friends", month: 12 });
  assert.equal(r[0].dest.id, "c");
});

test("沒有使用紀錄時不假裝有個人化推薦", () => {
  const r = recommendForUser(DESTS, { favorites: [], recent: [], prefs: null, month: 7 });
  assert.equal(r.hasSignals, false);
});

test("有收藏時推薦相似景點且不重複推薦已收藏的", () => {
  const r = recommendForUser(DESTS, { favorites: ["b"], recent: [], prefs: null, month: 4 });
  assert.equal(r.hasSignals, true);
  assert.ok(!r.items.some((x) => x.dest.id === "b"));
  assert.ok(r.items.every((x) => x.reasons.length > 0));
});

test("偏好測驗：不在適合月份的景點會被扣分", () => {
  const off = quizRecommend(DESTS, { styles: ["relax"], companion: "kids", month: 1 }, 3).find((x) => x.dest.id === "a");
  const on = quizRecommend(DESTS, { styles: ["relax"], companion: "kids", month: 7 }, 3).find((x) => x.dest.id === "a");
  assert.ok(on.score - off.score >= 3);
});
