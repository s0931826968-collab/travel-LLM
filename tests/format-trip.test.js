import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, daysRange, haversineKm, minutes } from "../frontend/js/lib/format.js";
import { activityCount, emptyPlan, estimateByCategory } from "../frontend/js/lib/trip.js";

test("日期加減（跨月）", () => {
  assert.equal(addDays("2026-01-30", 3), "2026-02-02");
});

test("天數區間與時間格式", () => {
  assert.equal(daysRange({ min: 3, max: 3 }), "3 天");
  assert.equal(daysRange({ min: 3, max: 5 }), "3–5 天");
  assert.equal(daysRange(null), null);
  assert.equal(minutes(90), "1 小時 30 分");
});

test("直線距離（台北—高雄約 300 公里）", () => {
  const km = haversineKm({ lat: 25.033, lng: 121.565 }, { lat: 22.627, lng: 120.301 });
  assert.ok(km > 280 && km < 310, String(km));
});

test("預算估算：住宿以兩人一房計算、未知費用另外計數", () => {
  const plan = emptyPlan({ days: 1 });
  plan.days[0].activities = [
    { id: "1", kind: "hotel", name: "飯店", estimatedCost: 3000 },
    { id: "2", kind: "food", name: "午餐", estimatedCost: 200 },
    { id: "3", kind: "sight", name: "公園", estimatedCost: null },
  ];
  const r = estimateByCategory(plan, 3);
  assert.equal(r.byCategory.lodging, 6000);
  assert.equal(r.byCategory.food, 600);
  assert.equal(r.total, 6600);
  assert.equal(r.unknown, 1);
  assert.equal(activityCount(plan), 3);
});
