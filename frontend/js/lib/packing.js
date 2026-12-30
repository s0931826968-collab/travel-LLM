import { locale, translateMessage } from "../core/i18n.js";

const BASE = ["護照（效期 6 個月以上）", "機票與住宿確認信", "網卡／漫遊", "充電器與行動電源", "常備藥品", "信用卡與外幣", "旅遊保險"];
const BY_CATEGORY = {
  snow: ["保暖外套與發熱衣", "防滑鞋", "手套與毛帽"],
  island: ["防曬乳", "泳衣", "太陽眼鏡"],
  adventure: ["好走的運動鞋", "雨具", "水壺"],
  nature: ["好走的鞋子", "雨具", "防蚊液"],
  onsen: ["換洗衣物", "小毛巾"],
  family: ["兒童用品與零食", "推車或背帶"],
  culture: ["好走的鞋子"],
};

const ALL = [...new Set([...BASE, ...Object.values(BY_CATEGORY).flat()])];
const canonicalSuggestion = (text) => ALL.find((key) => key === text || translateMessage("en", key) === text);

// Older records did not track the origin of their items. Recognize only exact
// known suggestion labels; all explicitly custom items keep their own text.
export function displayPackingItem(item, language = locale) {
  if (item.suggested === false) return item.text;
  const key = canonicalSuggestion(item.text);
  return key ? translateMessage(language, key) : item.text;
}

// Compare canonical suggestion names in both languages without changing storage.
export function suggestedItems(dest, existing = []) {
  const have = new Set(existing.map((x) => canonicalSuggestion(x.text) ?? x.text));
  const extra = (dest?.categories ?? []).flatMap((c) => BY_CATEGORY[c] ?? []);
  return [...new Set([...BASE, ...extra])].filter((t) => !have.has(t));
}
