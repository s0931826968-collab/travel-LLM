import { test } from "node:test";
import assert from "node:assert/strict";
import { englishLabel, normalizeLocale, translateMessage } from "../frontend/js/core/i18n.js";
import { applyFilters, emptyFilters } from "../frontend/js/lib/filters.js";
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
