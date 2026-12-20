import { test } from "node:test";
import assert from "node:assert/strict";
import { projectTrip } from "../public/js/lib/trip.js";

const act = (kind, estimatedCost) => ({ kind, estimatedCost, name: kind });
const plan = (acts) => ({ days: [{ day: 1, activities: acts }] });

test("行程地點估算 = 每人費用 × 人數；行程沒有住宿時，加上已記錄的住宿", () => {
  const p = plan([act("food", 500), act("sight", 200), act("shopping", null)]);
  const r = projectTrip(p, 3, [{ category: "lodging", amount: 5000 }]);
  assert.equal(r.itemized, (500 + 200) * 3);
  assert.deepEqual(r.added, { lodging: 5000 });
  assert.equal(r.total, 2100 + 5000);
  assert.equal(r.unknown, 1);
  assert.equal(r.hasHotel, false);
});

test("同一分類估算與實際都有時只算估算，不重複計算", () => {
  const p = plan([act("food", 500), act("hotel", 3000)]);
  const r = projectTrip(p, 3, [{ category: "food", amount: 9999 }, { category: "lodging", amount: 4000 }, { category: "flight", amount: 12000 }]);
  // 住宿兩人一房：3 人 → 2 間
  assert.equal(r.itemized, 500 * 3 + 3000 * 2);
  assert.deepEqual(r.added, { flight: 12000 });
  assert.equal(r.total, 7500 + 12000);
  assert.equal(r.hasHotel, true);
});

test("沒有行程時只有已記錄的支出", () => {
  const r = projectTrip(null, 2, [{ category: "flight", amount: 8000 }]);
  assert.equal(r.itemized, 0);
  assert.equal(r.total, 8000);
});
