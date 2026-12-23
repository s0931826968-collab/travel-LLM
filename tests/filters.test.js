import { test } from "node:test";
import assert from "node:assert/strict";
import { activeCount, applyFilters, emptyFilters, facetCounts, filtersFromQuery, filtersToQuery, sortDests } from "../frontend/js/lib/filters.js";
import { DESTS } from "./fixtures.js";

test("篩選條件可以和網址參數互轉", () => {
  const f = { ...emptyFilters(), q: "海", countries: ["日本"], month: "7", sort: "name" };
  const q = filtersToQuery(f);
  assert.deepEqual(q, { q: "海", month: "7", sort: "name", countries: "日本" });
  assert.deepEqual(filtersFromQuery(q), f);
  assert.equal(activeCount(f), 3);
});

test("不合法的網址參數會被忽略", () => {
  const f = filtersFromQuery({ month: "abc", sort: "hack" });
  assert.equal(f.month, "");
  assert.equal(f.sort, "recommended");
});

test("多條件篩選（同類 OR、跨類 AND）", () => {
  const f = { ...emptyFilters(), countries: ["日本"], categories: ["food", "island"] };
  assert.deepEqual(applyFilters(DESTS, f).map((d) => d.id), ["a", "b"]);
  f.month = "4";
  assert.deepEqual(applyFilters(DESTS, f).map((d) => d.id), ["b"]);
});

test("關鍵字與天數篩選", () => {
  assert.deepEqual(applyFilters(DESTS, { ...emptyFilters(), q: "小吃" }).map((d) => d.id), ["c"]);
  const short = applyFilters(DESTS, { ...emptyFilters(), days: ["short"] });
  assert.ok(short.every((d) => d.days.min <= 2));
});

test("facet 數量會忽略自己這一類的條件", () => {
  const f = { ...emptyFilters(), countries: ["台灣"] };
  const counts = facetCounts(DESTS, f, "countries", (d) => [d.country]);
  assert.equal(counts.get("日本"), 2);
  assert.equal(counts.get("台灣"), 1);
});

test("依預算排序", () => {
  assert.deepEqual(sortDests(DESTS, "budget-asc").map((d) => d.id), ["c", "a", "b"]);
  assert.deepEqual(sortDests(DESTS, "budget-desc").map((d) => d.id), ["b", "a", "c"]);
});

test("洲別與區域篩選", async () => {
  const { placeOf } = await import("../shared/taxonomy.js");
  assert.equal(placeOf("日本").continent.id, "asia");
  assert.equal(placeOf("挪威").region.label, "北歐");
  assert.equal(placeOf("火星").continent, null);
  const list = [...DESTS, { id: "d", name: "巴黎", country: "法國", city: "巴黎", description: "", tags: [], budget: "高" }];
  assert.deepEqual(applyFilters(list, { ...emptyFilters(), continents: ["europe"] }).map((d) => d.id), ["d"]);
  assert.deepEqual(applyFilters(list, { ...emptyFilters(), regions: ["east-asia"] }).map((d) => d.id), ["a", "b", "c"]);
  assert.deepEqual(applyFilters(list, { ...emptyFilters(), q: "歐洲" }).map((d) => d.id), ["d"]);
  assert.deepEqual(filtersFromQuery(filtersToQuery({ ...emptyFilters(), continents: ["asia"], regions: ["east-asia"] })).regions, ["east-asia"]);
});

test("城市篩選：臺與台視為同一縣市，台灣縣市分區", async () => {
  const { twAreaOf, cityKey } = await import("../shared/taxonomy.js");
  const tw = [
    { id: "t1", name: "安平古堡", country: "台灣", city: "臺南市", description: "", tags: [] },
    { id: "t2", name: "台南古城", country: "台灣", city: "台南市", description: "", tags: [] },
    { id: "t3", name: "台北101", country: "台灣", city: "臺北市", description: "", tags: [] },
  ];
  const f = { ...emptyFilters(), countries: ["台灣"], cities: ["台南市"] };
  assert.deepEqual(applyFilters(tw, f).map((d) => d.id), ["t1", "t2"]);
  assert.deepEqual(filtersFromQuery({ cities: "臺南市,台南市" }).cities, ["台南市"]);
  const counts = facetCounts(tw, f, "cities", (d) => [cityKey(d.city)]);
  assert.equal(counts.get("台南市"), 2);
  assert.equal(twAreaOf("臺北市")?.label, "北部");
  assert.equal(twAreaOf("花蓮縣")?.label, "東部");
  assert.equal(twAreaOf("巴黎"), null);
});
