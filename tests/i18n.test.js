import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { englishLabel, hasUntranslatedCatalogText, monthLabel, normalizeLocale, translateMessage } from "../frontend/js/core/i18n.js";
import { catalogContentEnglish } from "../frontend/js/locales/catalog-content-en.js";
import { applyFilters, emptyFilters } from "../frontend/js/lib/filters.js";
import { quizRecommend, recommendForUser } from "../frontend/js/lib/recommend.js";
import { DESTS } from "./fixtures.js";

test("supported languages and fallback", () => {
  assert.equal(normalizeLocale("en"), "en");
  assert.equal(normalizeLocale("zh-TW"), "zh-TW");
  assert.equal(normalizeLocale("fr"), "zh-TW");
  assert.equal(translateMessage("en", "首頁"), "Home");
  assert.equal(translateMessage("zh-TW", "首頁"), "首頁");
  assert.equal(translateMessage("en", "使用者自行輸入的內容"), "使用者自行輸入的內容");
  assert.equal(translateMessage("en", "伺服器錯誤（@0@）", [503]).includes("503"), true);
});

test("English country search aliases preserve canonical records", () => {
  assert.equal(englishLabel("日本"), "Japan");
  const list = applyFilters(DESTS, { ...emptyFilters(), q: "Japan" });
  assert.deepEqual(list.map((d) => d.id), ["a", "b"]);
  assert.ok(list.every((d) => d.country === "日本"));
});


const catalog = JSON.parse(readFileSync(new URL("../data/destinations.json", import.meta.url), "utf8"));
const hasHan = (value) => /\p{Script=Han}/u.test(value);

test("all bundled destination tags and seasons have English labels", () => {
  const values = new Set(catalog.flatMap((d) => [...(d.tags ?? []), d.bestSeason]).filter(Boolean));
  for (const value of values) {
    assert.ok(!hasHan(englishLabel(value)), `Missing English alias: ${value}`);
    assert.equal(translateMessage("zh-TW", value), value);
  }
  assert.equal(englishLabel("故宮"), "Forbidden City");
  assert.equal(englishLabel("胡同"), "Hutongs");
  assert.equal(englishLabel("皇家園林"), "Imperial Gardens");
  assert.equal(englishLabel("天池"), "Heaven Lake");
  assert.equal(englishLabel("火山"), "Volcanoes");
  assert.equal(englishLabel("滑雪"), "Skiing");
  for (const tag of ["摩天大樓", "宮殿", "古堡", "紀念建築", "紀念地", "山岳"]) {
    assert.ok(!hasHan(englishLabel(tag)), `Missing live catalog tag: ${tag}`);
  }
});

test("English tag search and canonical Chinese tag filtering return the same destination", () => {
  const query = { ...emptyFilters(), q: "Forbidden City" };
  assert.ok(applyFilters(catalog, query).some((d) => d.id === "cn-beijing"));
  const f = { ...emptyFilters(), tags: ["故宮"] };
  assert.deepEqual(applyFilters(catalog, f).map((d) => d.id), ["cn-beijing"]);
  assert.ok(catalog.find((d) => d.id === "cn-beijing").tags.includes("故宮"));
});

test("recommendation descriptions translate without changing scores or ranking", () => {
  const answers = { styles: ["culture"], budget: "10to30k", days: "d3", companion: "friends", month: 10 };
  const zh = quizRecommend(catalog, answers, 3, "zh-TW");
  const en = quizRecommend(catalog, answers, 3, "en");
  assert.deepEqual(en.map((r) => [r.dest.id, r.score]), zh.map((r) => [r.dest.id, r.score]));
  assert.ok(en.flatMap((r) => [...r.matches, ...r.reasons]).every((v) => !hasHan(v)));
  const ctx = { favorites: ["cn-beijing"], prefs: answers, month: 10 };
  const a = recommendForUser(catalog, ctx, 4, "zh-TW");
  const b = recommendForUser(catalog, ctx, 4, "en");
  assert.deepEqual(b.items.map((r) => [r.dest.id, r.score]), a.items.map((r) => [r.dest.id, r.score]));
  assert.ok(b.items.flatMap((r) => r.reasons).every((v) => !hasHan(v)));
});

test("all bundled descriptions, foods and travel tips have English translations", () => {
  for (const d of catalog) {
    assert.equal(hasUntranslatedCatalogText(d, "en"), false, d.id);
    assert.equal(hasUntranslatedCatalogText(d, "zh-TW"), false, d.id);
    for (const value of [d.description, ...d.foods, ...d.tips]) {
      const translated = englishLabel(value);
      if (hasHan(value)) assert.notEqual(translated, value, d.id);
      assert.ok(!hasHan(translated), d.id);
      assert.equal(translateMessage("zh-TW", value), value);
    }
  }
  const beijing = catalog.find((d) => d.id === "cn-beijing");
  assert.match(englishLabel(beijing.description), /Forbidden City/);
  assert.deepEqual(beijing.foods.map(englishLabel), ["Peking duck", "Noodles with soybean paste (zhajiangmian)", "Mutton hot pot"]);
  assert.match(englishLabel(beijing.tips[0]), /in advance/);
  assert.ok(applyFilters(catalog, { ...emptyFilters(), q: "Peking duck" }).some((d) => d.id === "cn-beijing"));
  assert.equal(hasUntranslatedCatalogText({ ...beijing, description: "後台新增的介紹" }, "en"), true);
  assert.equal(englishLabel("後台新增的介紹"), "後台新增的介紹");
  assert.equal(monthLabel(4, "en"), "Apr");
  assert.equal(monthLabel(4, "zh-TW"), "4月");
});

test("imported Wikipedia catalog descriptions retain attribution and fallback on edits", () => {
  const entries = Object.entries(catalogContentEnglish).filter(([source]) => source.includes("摘自維基百科"));
  assert.equal(entries.length, 13);
  for (const [source, translation] of entries) {
    assert.equal(englishLabel(source), translation);
    assert.ok(!hasHan(translation));
    assert.match(translation, /Chinese Wikipedia: .+, CC BY-SA 4\.0/);
    assert.equal(translateMessage("zh-TW", source), source);
    assert.equal(englishLabel(source + "更新"), source + "更新");
  }
});
