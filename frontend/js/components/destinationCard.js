import { locale, translateUi } from "../core/i18n.js";
import { h, icon, img } from "../core/dom.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { BUDGET_LEVELS, labelOf as rawLabelOf } from "../../../shared/taxonomy.js";
import { daysRange } from "../lib/format.js";
import { activityFromDestination } from "../lib/trip.js";
import { FavoriteButton } from "./favoriteButton.js";
import { openTripPicker } from "./tripPicker.js";

const labelOf = (list, id) => translateUi(rawLabelOf(list, id));

export const askAiHref = (d) => `#/planner?ask=${encodeURIComponent(locale === "en" ? `Tell me about ${translateUi(d.name)} (${d.name}). What are the must-see places and travel tips?` : `介紹一下${d.name}，有什麼必去景點和注意事項？`)}`;
export const planAiHref = (d) =>
  `#/planner?q=${encodeURIComponent(locale === "en" ? `Plan ${d.days ? `a ${d.days.min}-day` : "a"} trip to ${translateUi(d.name)} (${d.name}).` : `幫我規劃${d.name}${d.days ? ` ${d.days.min} 天` : ""}的行程`)}&dest=${encodeURIComponent(d.id)}${d.days ? `&days=${d.days.min}` : ""}&auto=1`;

export function CompareToggle(d) {
  const btn = h("button", { class: "glass-btn", type: "button" }, icon("columns-3"));
  const sync = () => {
    const on = store.get().compare.includes(d.id);
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? translateUi("從比較移除 @0@", [translateUi(d.name)]) : translateUi("加入比較 @0@", [translateUi(d.name)]));
    btn.title = on ? translateUi("從比較移除") : translateUi("加入比較（最多 3 個）");
  };
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = store.toggleCompare(d.id);
    if (!r.ok) toast(translateUi("最多同時比較 3 個目的地"), { type: "info", action: { label: translateUi("前往比較"), onClick: () => (location.hash = "#/compare") } });
    else toast(r.on ? translateUi("已加入比較：@0@", [translateUi(d.name)]) : translateUi("已從比較移除：@0@", [translateUi(d.name)]), { type: "info" });
  });
  sync();
  const unsub = store.subscribe((k) => {
    if (!btn.isConnected) return unsub();
    if (k === "compare" || k === "*") sync();
  });
  return btn;
}

/**
 * 景點卡片
 * @param {any} d 景點資料
 * @param {{reasons?: string[], headingLevel?: string}} [opts]
 */
export function DestinationCard(d, { reasons = null, headingLevel = "h3" } = {}) {
  const href = `#/destination/${encodeURIComponent(d.id)}`;
  return h(
    "article",
    { class: "dest-card" },
    h(
      "div",
      { class: "media" },
      img({ src: d.image?.url, alt: translateUi("@0@ 的照片", [translateUi(d.name)]), fallbackText: translateUi(d.name), fallbackIcon: "mountain" }),
      h("div", { class: "media-top" }, CompareToggle(d), FavoriteButton({ id: d.id, name: d.name })),
      d.image ? h("span", { class: "credit", title: `${d.image.credit}｜${d.image.license}` }, `© ${d.image.credit}｜${d.image.license}`) : null,
    ),
    h(
      "div",
      { class: "body" },
      h("div", { class: "loc" }, icon("map-pin"), `${translateUi(d.country)}・${translateUi(d.city)}`),
      h(headingLevel, null, h("a", { href }, translateUi(d.name))),
      h(
        "div",
        { class: "facts" },
        d.bestSeason ? h("span", { title: translateUi("最佳旅遊季節") }, icon("sun"), locale === "en" ? translateUi(d.bestSeason) : d.bestSeason.split("，")[0]) : null,
        d.days ? h("span", { title: translateUi("建議天數") }, icon("calendar"), translateUi("建議 @0@", [daysRange(d.days)])) : null,
        d.budget ? h("span", { title: translateUi("預算等級") }, icon("wallet"), labelOf(BUDGET_LEVELS, d.budget)) : null,
      ),
      reasons?.length
        ? h("div", { class: "reco-reason" }, h("ul", null, reasons.map((r) => h("li", null, icon("sparkle"), r))))
        : h("div", { class: "tags" }, (d.tags ?? []).slice(0, 3).map((t) => h("span", { class: "tag" }, translateUi(t)))),
      h(
        "div",
        { class: "actions" },
        h("a", { class: "btn btn-sm", href, "aria-label": translateUi("查看 @0@ 詳情", [translateUi(d.name)]) }, translateUi("查看詳情")),
        h("button", { class: "btn btn-sm", type: "button", onClick: () => openTripPicker({ activities: [activityFromDestination(d)], destination: d }) }, translateUi("加入行程")),
        h("a", { class: "btn btn-sm", href: askAiHref(d) }, icon("sparkles"), translateUi("問 AI")),
      ),
    ),
  );
}
