import { test } from "node:test";
import assert from "node:assert/strict";
import { projectTrip } from "../frontend/js/lib/trip.js";

const act = (kind, estimatedCost) => ({ kind, estimatedCost, name: kind });
const plan = (acts) => ({ days: [{ day: 1, activities: acts }] });

test("預估總花費 = 已記錄的實際支出 + 還沒記錄的分類的 AI 估算", () => {
  const p = plan([act("food", 500), act("sight", 200), act("shopping", null)]);
  const r = projectTrip(p, 3, [{ category: "lodging", amount: 8000 }, { category: "flight", amount: 40000 }]);
  assert.equal(r.actual, 48000);
  assert.equal(r.itemized, (500 + 200) * 3);
  assert.equal(r.remainingTotal, 2100);
  assert.equal(r.total, 48000 + 2100);
  assert.equal(r.unknown, 1);
});

test("分類已有實際支出時改用實際金額，不再加估算（不重複計算）", () => {
  const p = plan([act("food", 500), act("hotel", 3000)]);
  const r = projectTrip(p, 3, [{ category: "food", amount: 2000 }]);
  // 住宿兩人一房：3 人 → 2 間
  assert.deepEqual(r.remaining, { lodging: 6000 });
  assert.deepEqual(r.replaced, ["food"]);
  assert.equal(r.total, 2000 + 6000);
  assert.equal(r.total, r.actual + r.remainingTotal);
  assert.equal(r.hasHotel, true);
});

test("沒有行程時只有已記錄的支出", () => {
  const r = projectTrip(null, 2, [{ category: "flight", amount: 8000 }]);
  assert.equal(r.remainingTotal, 0);
  assert.equal(r.total, 8000);
});
