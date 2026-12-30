import { test } from "node:test";
import assert from "node:assert/strict";
import { displayDestination, displayTripTitle, generatedTripTitle } from "../frontend/js/lib/tripTitle.js";

const hokkaido = { id: "jp-hokkaido", name: "北海道（札幌・小樽）" };
const plan = { destination: hokkaido.name, destinationId: hokkaido.id, days: Array.from({ length: 5 }, (_, i) => ({ day: i + 1 })) };

test("saved automatic titles and mixed-language titles are localized without rewriting trips", () => {
  for (const name of ["北海道（札幌・小樽） 5 天行程", "北海道（札幌・小樽） · 5-day trip"]) {
    const trip = { name, autoName: true, plan };
    const before = structuredClone(trip);
    assert.equal(displayTripTitle(trip, hokkaido, "en"), "Hokkaido (Sapporo & Otaru) · 5-day trip");
    assert.equal(displayTripTitle(trip, hokkaido, "zh-TW"), "北海道（札幌・小樽） 5 天行程");
    assert.deepEqual(trip, before);
  }
  const tainan = { name: "台南古城 2 天行程", plan: { destination: "台南古城", days: [{}, {}] } };
  assert.equal(displayTripTitle(tainan, null, "en"), "Tainan Old Town · 2-day trip");
  assert.equal(generatedTripTitle({ destination: "北海道", days: plan.days }, hokkaido, "en"), "Hokkaido · 5-day trip");
});

test("custom names are preserved; duplicate suffix and short default titles are localized", () => {
  assert.equal(displayTripTitle({ name: "我的畢業旅行", autoName: false, plan }, hokkaido, "en"), "我的畢業旅行");
  assert.equal(displayTripTitle({ name: "北海道親子夏日行", plan }, hokkaido, "en"), "北海道親子夏日行");
  assert.equal(displayTripTitle({ name: "北海道（札幌・小樽） 5 天行程", autoName: false, plan }, hokkaido, "en"), "北海道（札幌・小樽） 5 天行程");
  assert.equal(displayTripTitle({ name: "北海道（札幌・小樽） 5 天行程（副本）", autoName: true, plan }, hokkaido, "en"), "Hokkaido (Sapporo & Otaru) · 5-day trip (copy)");
  assert.equal(displayTripTitle({ name: "北海道（札幌・小樽） 之旅", plan }, hokkaido, "en"), "Trip to Hokkaido (Sapporo & Otaru)");
  assert.equal(displayDestination({ ...plan, destination: "Hokkaido (Sapporo & Otaru)" }, hokkaido, "zh-TW"), hokkaido.name);
});
