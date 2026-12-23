import { test } from "node:test";
import assert from "node:assert/strict";
import { applyLocalChanges } from "../frontend/js/lib/syncMerge.js";

const KEYS = ["favorites", "lists", "recent", "prefs", "compare"];
const base = { favorites: [], lists: [], recent: [], prefs: null, compare: [], trips: [] };
const trip = (id, updatedAt, name = id) => ({ id, updatedAt, name });

test("載入期間新增／取消收藏：套用到雲端資料，雲端原有收藏保留", () => {
  const cloud = { ...base, favorites: ["a", "b", "x"] };
  const before = { ...base, favorites: ["a", "b"] };
  const during = { ...base, favorites: ["b", "c"] };
  assert.deepEqual(applyLocalChanges(cloud, before, during, KEYS).favorites, ["b", "x", "c"]);
});

test("載入期間沒改的欄位用雲端版本，有改的用本機版本", () => {
  const cloud = { ...base, prefs: { styles: ["food"] }, compare: ["a"] };
  const before = { ...base, prefs: null, compare: [] };
  const during = { ...base, prefs: null, compare: ["b"] };
  const out = applyLocalChanges(cloud, before, during, KEYS);
  assert.deepEqual(out.prefs, { styles: ["food"] });
  assert.deepEqual(out.compare, ["b"]);
});

test("載入期間新增、修改、刪除行程都會保留；雲端其他行程不受影響", () => {
  const cloud = { ...base, trips: [trip("t1", 1), trip("t2", 1), trip("cloud", 5)] };
  const before = { ...base, trips: [trip("t1", 1), trip("t2", 1)] };
  const during = { ...base, trips: [trip("t1", 2, "改過"), trip("new", 3)] };
  const out = applyLocalChanges(cloud, before, during, KEYS);
  assert.deepEqual(out.trips.map((t) => t.id).sort(), ["cloud", "new", "t1"]);
  assert.equal(out.trips.find((t) => t.id === "t1").name, "改過");
});
