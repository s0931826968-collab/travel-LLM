import { test } from "node:test";
import assert from "node:assert/strict";
import { duplicateOf, normName } from "../backend/importer.js";

test("一鍵匯入：名稱正規化（臺→台、去括號與空白）", () => {
  assert.equal(normName("雪山 (台灣)"), "雪山");
  assert.equal(normName("臺北市立動物園"), "台北市立動物園");
  assert.equal(normName("Taipei 101"), "taipei101");
});

test("一鍵匯入：判斷是否與既有景點重複", () => {
  const known = [
    { id: "tw-kenting", name: "墾丁", location: { lat: 21.95, lng: 120.8 } },
    { id: "tw-x", name: "某景點", qid: "Q1" },
    { id: "tw-jiufen", name: "九份老街", wikiTitle: "九份", location: null },
    { id: "tw-taipei", name: "台北", location: { lat: 25.04, lng: 121.56 } },
  ];
  const at = { lat: 0, lng: 0 };
  assert.equal(duplicateOf({ qid: "Q9", names: ["墾丁國家公園"], ...at }, known)?.id, "tw-kenting", "只差通稱「國家公園」");
  assert.equal(duplicateOf({ qid: "Q1", names: ["別的名字"], ...at }, known)?.id, "tw-x", "同一個 Wikidata 項目");
  assert.equal(duplicateOf({ qid: "Q9", names: ["九份"], ...at }, known)?.id, "tw-jiufen", "只差通稱「老街」");
  assert.equal(duplicateOf({ qid: "Q9", names: ["燈塔"], lat: 21.951, lng: 120.8 }, known)?.id, "tw-kenting", "300 公尺內視為同一地點");
  // 城市層級的既有景點不會擋掉城市裡的景點
  assert.equal(duplicateOf({ qid: "Q9", names: ["台北101"], lat: 25.033, lng: 121.565 }, known), undefined, "台北≠台北101");
  assert.equal(duplicateOf({ qid: "Q9", names: ["象山"], lat: 25.027, lng: 121.576 }, known), undefined);
  assert.equal(duplicateOf({ qid: "Q9", names: ["日月潭"], ...at }, known), undefined);
});
