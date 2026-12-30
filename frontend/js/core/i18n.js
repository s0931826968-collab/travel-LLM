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
    if (node.parentElement?.closest("select, [data-language], [data-language-label]")) continue;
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
  const trigger = document.getElementById("language-select");
  const menu = document.getElementById("language-options");
  if (!trigger || !menu) return;
  const control = trigger.closest(".language-control");
  const options = [...menu.querySelectorAll("[data-language]")];
  const current = options.find((option) => option.dataset.language === locale);
  trigger.querySelector("[data-language-label]").textContent = current.textContent;
  trigger.setAttribute("aria-label", `${translateUi("語言")}: ${current.textContent}`);
  options.forEach((option) => option.setAttribute("aria-pressed", String(option === current)));
  // Remember a valid shared-link language choice too.
  try { localStorage.setItem(LANGUAGE_KEY, locale); } catch { /* optional persistence */ }

  function setOpen(open, focusTrigger = false) {
    menu.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (focusTrigger) trigger.focus();
  }

  trigger.addEventListener("click", () => setOpen(menu.hidden));
  document.addEventListener("click", (event) => {
    if (!control.contains(event.target)) setOpen(false);
  });
  control.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !control.contains(event.relatedTarget)) setOpen(false);
  });
  control.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const index = options.indexOf(document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
        : index < 0 ? options.indexOf(current)
          : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      setOpen(true);
      options[next].focus();
    }
  });
  menu.addEventListener("click", (event) => {
    const option = event.target.closest("[data-language]");
    if (!option) return;
    setOpen(false, true);
    const next = normalizeLocale(option.dataset.language);
    if (next === locale) return;
    // Avoid interrupting an ongoing chat/planning request. Other planner or
    // admin edits may contain unsaved text; confirm before reloading.
    if (document.querySelector(".chat-input button[type=submit]:disabled") ||
        ((location.hash.startsWith("#/planner") || location.hash.startsWith("#/admin")) &&
          !window.confirm(translateUi("切換語言將重新載入此頁面；尚未送出的輸入可能會遺失。是否繼續？")))) {
      return;
    }
    try { localStorage.setItem(LANGUAGE_KEY, next); } catch { /* URL is the fallback */ }
    const url = new URL(location.href);
    url.searchParams.set("lang", next);
    location.replace(url.href);
  });
}
