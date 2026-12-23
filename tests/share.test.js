import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeTrip, encodeTrip } from "../frontend/js/lib/share.js";

test("分享連結只包含行程，不含支出、清單與對話", async () => {
  const trip = {
    name: "測試行程", startDate: "2026-07-01", travelers: 2,
    plan: { destination: "沖繩", days: [{ day: 1, title: "抵達", activities: [{ id: "x", name: "國際通" }] }] },
    budget: { total: 50000, expenses: [{ amount: 1000 }] }, checklist: [{ text: "護照" }], messages: [{ role: "user", content: "秘密" }],
  };
  const code = await encodeTrip(trip);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  const back = await decodeTrip(code);
  assert.equal(back.name, "測試行程");
  assert.equal(back.plan.days[0].activities[0].name, "國際通");
  assert.equal(back.budget, undefined);
  assert.equal(back.messages, undefined);
  assert.equal(back.checklist, undefined);
});

test("壞掉的分享連結會丟出錯誤", async () => {
  await assert.rejects(decodeTrip("not-a-valid-code"));
});
