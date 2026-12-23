import { test } from "node:test";
import assert from "node:assert/strict";
import { ShareRequest } from "../backend/requests.js";
import { shareId } from "../backend/shares.js";

const input = (extra = {}) => ({ v: 1, name: "峴港 4 天", startDate: "2026-07-01", travelers: 2, plan: { destination: "峴港", duration: 1, days: [{ day: 1, activities: [{ id: "a1", name: "美溪沙灘", note: "帶毛巾", imageUrl: "https://example.com/a.jpg", latitude: 16.06, longitude: 108.24 }] }] }, ...extra });

test("分享只保存行程，預算、清單與對話一律捨棄", () => {
  const trip = ShareRequest.parse(input({ budget: { total: 50000 }, checklist: [{ text: "護照" }], messages: [{ content: "秘密" }], id: "t1", uid: "someone" }));
  assert.deepEqual(Object.keys(trip).sort(), ["name", "plan", "startDate", "travelers"]);
  const a = trip.plan.days[0].activities[0];
  assert.deepEqual([a.name, a.note, a.imageUrl, a.latitude], ["美溪沙灘", "帶毛巾", "https://example.com/a.jpg", 16.06]);
  assert.equal(ShareRequest.safeParse(input({ plan: { destination: "峴港", duration: 1, days: [] } })).success, false);
  const note = "字".repeat(500);
  const days = Array.from({ length: 30 }, (_, i) => ({ day: i + 1, activities: Array(40).fill({ name: "景點", note }) }));
  assert.equal(ShareRequest.safeParse(input({ plan: { destination: "峴港", duration: 30, days } })).success, false, "太大的行程不能存");
});

test("分享代碼：10 個不易看錯的字；同一個人分享同樣內容得到同一個代碼", () => {
  const trip = ShareRequest.parse(input());
  const id = shareId("u1", trip);
  assert.match(id, /^[2-9A-HJ-NP-Za-km-z]{10}$/);
  assert.equal(shareId("u1", ShareRequest.parse(input())), id);
  const others = [shareId("u2", trip), shareId(null, trip), shareId("u1", ShareRequest.parse(input({ name: "峴港 5 天" })))];
  assert.equal(new Set([id, ...others]).size, 4, "換人或改過內容就是不同代碼");
});
