// UI messages use the original Traditional Chinese text as keys. Missing English
// entries fall back to the original text. Never translate IDs or user content.
import { english } from "../locales/en.js";
import { catalogEnglish } from "../locales/catalog-en.js";
import { catalogContentEnglish } from "../locales/catalog-content-en.js";

export const LANGUAGE_KEY = "travel.locale";
export const LANGUAGES = ["zh-TW", "en"];
export const normalizeLocale = (value) => LANGUAGES.includes(value) ? value : "zh-TW";

function readLocale() {
  // URL override also works when storage is unavailable.
  try {
    const fromURL = new URLSearchParams(globalThis.location?.search ?? "").get("lang");
    if (LANGUAGES.includes(fromURL)) return fromURL;
    return normalizeLocale(globalThis.localStorage?.getItem(LANGUAGE_KEY));
  } catch {
    return "zh-TW";
  }
}

export const locale = readLocale();

export function translateMessage(language, message, args = []) {
  if (typeof message !== "string") return message;
  const pattern = language === "en"
    ? (Object.hasOwn(english, message) ? english[message] : Object.hasOwn(catalogEnglish, message) ? catalogEnglish[message] : Object.hasOwn(catalogContentEnglish, message) ? catalogContentEnglish[message] : message)
    : message;
  return pattern.replace(/@(\d+)@/g, (match, i) => Number(i) < args.length ? String(args[Number(i)]) : match);
}

export const translateUi = (message, args) => translateMessage(locale, message, args);
export const englishLabel = (message) => translateMessage("en", message);
export const listSeparator = locale === "en" ? ", " : "、";
export const monthLabel = (month, language = locale) => language === "en"
  ? new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, month - 1, 1)))
  : `${month}月`;

// A new or edited catalog value without an English translation must retain its
// original text rather than showing stale translations or silently hiding it.
export function hasUntranslatedCatalogText(d, language = locale) {
  if (language !== "en") return false;
  return [d.name, d.country, d.city, d.description, d.bestSeason, ...(d.tags ?? []), ...(d.foods ?? []), ...(d.tips ?? [])]
    .filter(Boolean).some((value) => /\p{Script=Han}/u.test(englishLabel(value)));
}

// The index shell is static, trusted markup; translate only its initial text
// and accessibility labels before dynamic views or account data are rendered.
function localizeShell(root) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest("select")) continue;
    const value = node.nodeValue;
    const trimmed = value.trim();
    if (trimmed) node.nodeValue = value.replace(trimmed, translateUi(trimmed));
  }
  for (const el of [root, ...root.querySelectorAll("[aria-label], [title]")]) {
    if (el.matches("select")) continue;
    for (const attr of ["aria-label", "title"]) {
      if (el.hasAttribute(attr)) el.setAttribute(attr, translateUi(el.getAttribute(attr)));
    }
  }
}

export function initLanguage() {
  document.documentElement.lang = locale === "en" ? "en" : "zh-Hant-TW";
  document.title = translateUi(document.title);
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.content = translateUi(meta.content);
  document.querySelectorAll(".skip-link, #navbar, #drawer, .footer, .bottom-nav").forEach(localizeShell);
  const select = document.getElementById("language-select");
  if (!select) return;
  select.value = locale;
  // Remember a valid shared-link language choice too.
  try { localStorage.setItem(LANGUAGE_KEY, locale); } catch { /* optional persistence */ }
  select.setAttribute("aria-label", translateUi("語言"));
  select.addEventListener("change", () => {
    const next = normalizeLocale(select.value);
    if (next === locale) return;
    // Avoid interrupting an ongoing chat/planning request. Other planner or
    // admin edits may contain unsaved text; confirm before reloading.
    if (document.querySelector(".chat-input button[type=submit]:disabled") ||
        ((location.hash.startsWith("#/planner") || location.hash.startsWith("#/admin")) &&
          !window.confirm(translateUi("切換語言將重新載入此頁面；尚未送出的輸入可能會遺失。是否繼續？")))) {
      select.value = locale;
      return;
    }
    try { localStorage.setItem(LANGUAGE_KEY, next); } catch { /* URL is the fallback */ }
    const url = new URL(location.href);
    url.searchParams.set("lang", next);
    location.replace(url.href);
  });
}
