import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderChatSources, resolveChatDestination } from "../frontend/js/lib/chatSources.js";
import { displayPackingItem, suggestedItems } from "../frontend/js/lib/packing.js";

const catalog = JSON.parse(readFileSync(new URL("../data/destinations.json", import.meta.url), "utf8"));

// Minimal DOM stub exercises the actual render function and its text-only
// node construction without a browser or a paid AI request.
class TestNode {
  constructor(tag, text = "") {
    this.tag = tag;
    this.text = text;
    this.children = [];
    this.attributes = {};
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  appendChild(child) { this.children.push(child); return child; }
  get textContent() { return this.text + this.children.map((child) => child.textContent).join(""); }
}

test("AI source links render English names and retain the same IDs in both languages", (t) => {
  const oldNode = globalThis.Node, oldDocument = globalThis.document;
  globalThis.Node = TestNode;
  globalThis.document = {
    createElement: (tag) => new TestNode(tag),
    createTextNode: (text) => new TestNode("#text", text),
  };
  t.after(() => {
    if (oldNode === undefined) delete globalThis.Node; else globalThis.Node = oldNode;
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
  });
  const sources = ["cn-sanya", "my-langkawi", "cn-xiamen", "sg-sentosa"].map((id) => {
    const { name } = catalog.find((d) => d.id === id);
    return { id, name };
  });
  const before = structuredClone(sources);
  const en = renderChatSources(sources, "en");
  const zh = renderChatSources(sources, "zh-TW");
  assert.equal(en.className, "chat-sources");
  assert.equal(en.children[0].textContent, "Database");
  assert.equal(zh.children[0].textContent, "資料庫");
  assert.deepEqual(en.children.slice(1).map((el) => el.textContent), ["Sanya", "Langkawi", "Xiamen & Gulangyu", "Sentosa"]);
  assert.deepEqual(zh.children.slice(1).map((el) => el.textContent), before.map((source) => source.name));
  for (const [i, source] of sources.entries()) {
    assert.equal(en.children[i + 1].attributes.href, `#/destination/${source.id}`);
    assert.equal(zh.children[i + 1].attributes.href, en.children[i + 1].attributes.href);
  }
  assert.deepEqual(sources, before);
  assert.equal(renderChatSources([], "en"), null);
  assert.equal(renderChatSources([{ id: "new%place", name: "未翻譯的新景點" }], "en").children[1].attributes.href, "#/destination/new%25place");
  assert.equal(renderChatSources([{ id: "new", name: "未翻譯的新景點" }], "en").children[1].textContent, "未翻譯的新景點");
});

test("inline destination links resolve existing Chinese and English catalog names", () => {
  assert.equal(resolveChatDestination("Sanya", catalog), "#/destination/cn-sanya");
  assert.equal(resolveChatDestination("三亞", catalog), "#/destination/cn-sanya");
  assert.equal(resolveChatDestination("Xiamen & Gulangyu", catalog), "#/destination/cn-xiamen");
  assert.equal(resolveChatDestination("not in the catalog", catalog), null);
});

test("legacy and new packing suggestions switch language without modifying saved text or checked state", () => {
  const legacy = [
    { id: "1", text: "機票與住宿確認信", done: true },
    { id: "2", text: "網卡／漫遊", done: false },
    { id: "3", text: "充電器與行動電源", done: false },
    { id: "4", text: "Sunscreen", done: true },
  ];
  const before = structuredClone(legacy);
  assert.deepEqual(legacy.map((item) => displayPackingItem(item, "en")), ["Flight and hotel confirmations", "SIM card / roaming", "Charger and power bank", "Sunscreen"]);
  assert.deepEqual(legacy.map((item) => displayPackingItem(item, "zh-TW")), ["機票與住宿確認信", "網卡／漫遊", "充電器與行動電源", "防曬乳"]);
  assert.deepEqual(legacy, before);
  const custom = { id: "5", text: "機票與住宿確認信", done: true, suggested: false };
  assert.equal(displayPackingItem(custom, "en"), custom.text);
  assert.equal(displayPackingItem({ text: "自己的藥盒" }, "en"), "自己的藥盒");
  assert.equal(displayPackingItem({ text: "防滑鞋", suggested: true }, "en"), "Non-slip shoes");
});

test("packing suggestions are translated for all supported categories, with no duplicate across languages", () => {
  const dest = { categories: ["snow", "island", "adventure", "nature", "onsen", "family", "culture"] };
  const all = suggestedItems(dest);
  assert.ok(all.length > 7);
  for (const text of all) {
    const item = { text, suggested: true };
    assert.ok(!/\p{Script=Han}/u.test(displayPackingItem(item, "en")), text);
    assert.equal(displayPackingItem(item, "zh-TW"), text);
  }
  const existing = [{ text: "機票與住宿確認信" }, { text: "SIM card / roaming" }, { text: "Sunscreen", suggested: false }];
  const remaining = suggestedItems(dest, existing);
  for (const text of ["機票與住宿確認信", "網卡／漫遊", "防曬乳"]) assert.ok(!remaining.includes(text));
  assert.deepEqual(suggestedItems(dest, all.map((text) => ({ text: displayPackingItem({ text }, "en") }))), []);
});
