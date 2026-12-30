// Localize generated titles at display time. A trip's stored name and plan
// are not changed by merely switching languages.
import { locale, translateMessage } from "../core/i18n.js";

const hasHan = (s) => /\p{Script=Han}/u.test(s ?? "");
const t = (language, message, args) => translateMessage(language, message, args);

export function displayDestination(plan, destination, language = locale) {
  const raw = plan?.destination || destination?.name || "";
  const known = destination?.name;
  if (language === "en") {
    const alias = t(language, raw);
    if (!hasHan(alias) || !known) return alias;
    const catalogAlias = t(language, known);
    return hasHan(catalogAlias) ? alias : catalogAlias;
  }
  if (known && raw === t("en", known)) return known;
  return raw === "My trip" ? "我的旅程" : raw;
}

export function generatedTripTitle(plan, destination, language = locale) {
  const place = displayDestination(plan, destination, language);
  return t(language, "@0@ @1@ 天行程", [place || t(language, "我的旅程"), plan?.days?.length ?? plan?.duration ?? 1]);
}

export function displayTripTitle(trip, destination, language = locale) {
  const original = trip?.name ?? "";
  // A user who explicitly renamed the trip owns that text.
  if (trip?.autoName === false) return original;

  // Older duplicates append a suffix to the original stored title.
  let name = original;
  let copies = 0;
  while (/(?:（副本）|\s*\(copy\))$/i.test(name)) {
    copies++;
    name = name.replace(/(?:（副本）|\s*\(copy\))$/i, "").trimEnd();
  }
  const withCopies = (value) => {
    for (let i = 0; i < copies; i++) value = t(language, "@0@（副本）", [value]);
    return value;
  };
  const plan = trip?.plan;
  if (plan?.days?.length) {
    // AutoName was optional in older versions; recognize only the historic
    // generated patterns whose destination agrees with the structured plan.
    const places = new Set([plan.destination, destination?.name,
      displayDestination(plan, destination, "en"), displayDestination(plan, destination, "zh-TW"),
      t("en", plan.destination)].filter(Boolean));
    const old = name.match(/^(.+?)\s+(\d+)\s*天行程$/u)
      ?? name.match(/^(.+?)\s*[·・]\s*(\d+)-day trip$/i);
    if (trip.autoName === true || (old && places.has(old[1].trim()))) {
      return withCopies(generatedTripTitle(plan, destination, language));
    }
    const short = name.match(/^(.+?)\s*之旅$/u) ?? name.match(/^Trip to (.+)$/i);
    if (short && places.has(short[1].trim())) {
      return withCopies(t(language, "@0@ 之旅", [displayDestination(plan, destination, language)]));
    }
  }
  const draft = name.match(/^(?:旅遊規劃|Travel plan)\s+(.+)$/u);
  if (draft && trip?.autoName === true) return withCopies(t(language, "旅遊規劃 @0@", [draft[1]]));
  if (["未命名行程", "我的新行程", "Untitled trip", "My new trip"].includes(name)) {
    const key = name === "Untitled trip" ? "未命名行程" : name === "My new trip" ? "我的新行程" : name;
    return withCopies(t(language, key));
  }
  return original;
}
