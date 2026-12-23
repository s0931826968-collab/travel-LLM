import { test } from "node:test";
import assert from "node:assert/strict";
import { carryOverGeo, normalizePlan } from "../backend/plan.js";
import type { PublicDestination } from "../backend/rag.js";

const known = new Map<string, PublicDestination>([
  ["jp-okinawa", { id: "jp-okinawa", name: "沖繩", location: { lat: 26.2, lng: 127.7, source: "OpenStreetMap Nominatim" }, image: { url: "https://upload.wikimedia.org/x.jpg", credit: "c", license: "CC BY-SA", sourceUrl: "https://commons.wikimedia.org" } } as unknown as PublicDestination],
]);

const raw = {
  destination: "沖繩", destinationId: "jp-okinawa", duration: 9, travelers: 2, currency: "TWD", estimatedBudget: 40000, summary: "s", tips: [],
  days: [
    { day: 2, title: "第二天", activities: [{ kind: "food", name: "國際通", time: "12:00", placeId: "made-up-id", latitude: 1, longitude: 2 }] },
    { day: 1, title: "第一天", activities: [{ kind: "sight", name: "沖繩", placeId: "jp-okinawa", time: "09:00" }, { kind: "sight", name: "沖繩美麗海水族館", placeId: "jp-okinawa", time: "13:00" }] },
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

test("normalizePlan：景點內的子景點不套用城市座標，但保留景點連結", () => {
  const p = normalizePlan(raw, known)!;
  const aquarium = p.days[0].activities[1];
  assert.equal(aquarium.placeId, "jp-okinawa");
  assert.equal(aquarium.latitude, null);
  assert.equal(aquarium.imageUrl, null);
});

test("isSamePlace：全名或分段名稱才算同一個景點", async () => {
  const { isSamePlace } = await import("../backend/plan.js");
  const hokkaido = { name: "北海道（札幌・小樽）" } as unknown as PublicDestination;
  assert.equal(isSamePlace("札幌", hokkaido), true);
  assert.equal(isSamePlace("北海道（札幌・小樽）", hokkaido), true);
  assert.equal(isSamePlace("小樽運河", hokkaido), false);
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

test("混合檢索：地區範圍與關鍵字加權", async () => {
  const { scopeCountries, keywordBoost } = await import("../backend/rag.js");
  assert.deepEqual(scopeCountries("北歐看極光")?.sort(), ["挪威", "芬蘭"].sort());
  assert.ok(scopeCountries("想去歐洲")!.includes("葡萄牙"));
  assert.deepEqual(scopeCountries("北美自駕")?.sort(), ["加拿大", "墨西哥", "美國"].sort());
  assert.equal(scopeCountries("推薦海島"), null);
  const base = { name: "特羅姆瑟", country: "挪威", city: "特羅姆斯郡", tags: ["極光"], bestSeason: "", budget: "高", description: "x", tips: [], months: [], days: null, audiences: ["couple"], categories: ["snow"], foods: [], location: null, image: null, featured: false, featuredOrder: null };
  assert.ok(keywordBoost("北歐看極光", base) > keywordBoost("北歐美食", base));
  assert.ok(keywordBoost("便宜的美食", { ...base, budget: "低", categories: ["food"] }) > keywordBoost("便宜的美食", { ...base, categories: ["food"] }));
});

test("normalizePlan：代表料理只保留餐廳、而且在清單內的", () => {
  const acts = [{ kind: "food", name: "A", dish: "鰻魚飯" }, { kind: "food", name: "B", dish: "不存在的料理" }, { kind: "sight", name: "C", dish: "壽司" }];
  const p = normalizePlan({ ...raw, days: [{ day: 1, activities: acts }] }, known)!;
  assert.deepEqual(p.days[0].activities.map((a) => a.dish), ["鰻魚飯", null, null]);
});
