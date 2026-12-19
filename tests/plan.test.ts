import { test } from "node:test";
import assert from "node:assert/strict";
import { carryOverGeo, normalizePlan } from "../src/plan.js";
import type { PublicDestination } from "../src/rag.js";

const known = new Map<string, PublicDestination>([
  ["jp-okinawa", { id: "jp-okinawa", name: "沖繩", location: { lat: 26.2, lng: 127.7, source: "OpenStreetMap Nominatim" }, image: { url: "https://upload.wikimedia.org/x.jpg", credit: "c", license: "CC BY-SA", sourceUrl: "https://commons.wikimedia.org" } } as unknown as PublicDestination],
]);

const raw = {
  destination: "沖繩", destinationId: "jp-okinawa", duration: 9, travelers: 2, currency: "TWD", estimatedBudget: 40000, summary: "s", tips: [],
  days: [
    { day: 2, title: "第二天", activities: [{ kind: "food", name: "國際通", time: "12:00", placeId: "made-up-id", latitude: 1, longitude: 2 }] },
    { day: 1, title: "第一天", activities: [{ kind: "sight", name: "沖繩美麗海水族館", placeId: "jp-okinawa", time: "09:00" }] },
  ],
};

test("normalizePlan：重新排序天數並修正天數", () => {
  const p = normalizePlan(raw, known, { startDate: "2026-07-01" })!;
  assert.deepEqual(p.days.map((d) => d.title), ["第一天", "第二天"]);
  assert.equal(p.duration, 2);
  assert.equal(p.startDate, "2026-07-01");
});

test("normalizePlan：座標只來自資料庫，AI 給的座標與不存在的 id 會被移除", () => {
  const p = normalizePlan(raw, known)!;
  const [a1] = p.days[0].activities;
  const [a2] = p.days[1].activities;
  assert.equal(a1.latitude, 26.2);
  assert.match(String(a1.geoSource), /資料庫/);
  assert.equal(a2.placeId, null);
  assert.equal(a2.latitude, null);
  assert.equal(a2.longitude, null);
  assert.ok(a1.id && a2.id);
});

test("normalizePlan：格式錯誤回傳 null", () => {
  assert.equal(normalizePlan({ foo: 1 }, known), null);
});

test("normalizePlan：不存在的 destinationId 改為 null", () => {
  const p = normalizePlan({ ...raw, destinationId: "fake" }, known)!;
  assert.equal(p.destinationId, null);
});

test("carryOverGeo：修改行程時保留已定位的座標", () => {
  const prev = normalizePlan(raw, known)!;
  prev.days[1].activities[0].latitude = 26.21;
  prev.days[1].activities[0].longitude = 127.68;
  prev.days[1].activities[0].geoSource = "OpenStreetMap Nominatim";
  const next = carryOverGeo(normalizePlan(raw, known)!, prev);
  assert.equal(next.days[1].activities[0].latitude, 26.21);
});
