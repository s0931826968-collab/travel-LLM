import { locale, translateUi } from "../core/i18n.js";
import { h, icon, img, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, labelOf as rawLabelOf, placeOf } from "../../../shared/taxonomy.js";
import { planAiHref } from "../components/destinationCard.js";
import { emptyState, errorState } from "../components/states.js";
import { daysRange } from "../lib/format.js";

const labelOf = (list, id) => translateUi(rawLabelOf(list, id));

export async function render(page) {
  const body = h("div");
  mount(page, h("div", { class: "container" }, h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, translateUi("目的地比較")), h("p", null, translateUi("最多同時比較 3 個目的地的預算、季節、特色與適合族群。"))), body));
  let dests = [];
  try {
    dests = await api.destinations();
  } catch (err) {
    mount(body, errorState({ message: err.message, onRetry: () => render(page) }));
    return;
  }
  draw();
  const unsub = store.subscribe((k) => (k === "compare" || k === "*") && draw());
  return unsub;

  function draw() {
    const ids = store.get().compare;
    const items = ids.map((id) => dests.find((d) => d.id === id)).filter(Boolean);
    const addSelect = h("select", { class: "select", style: { width: "auto" }, "aria-label": translateUi("加入比較的目的地"), disabled: items.length >= 3, onChange: (e) => { if (e.target.value) store.toggleCompare(e.target.value); } },
      h("option", { value: "" }, items.length >= 3 ? translateUi("已達 3 個上限") : translateUi("＋ 加入目的地…")),
      dests.filter((d) => !ids.includes(d.id)).map((d) => h("option", { value: d.id }, translateUi(d.name))),
    );
    if (!items.length) {
      mount(body, h("div", { style: { display: "flex", justifyContent: "center", marginBottom: "16px" } }, addSelect), emptyState({ iconName: "columns-3", title: translateUi("還沒有選擇要比較的目的地"), text: translateUi("在景點卡片左上角點「比較」圖示，或從上方選單加入。") }));
      return;
    }
    const rows = [
      [translateUi("洲別・區域"), (d) => { const p = placeOf(d.country); return p.continent ? `${translateUi(p.continent.label)}・${translateUi(p.region.label)}` : "—"; }],
      [translateUi("國家・城市"), (d) => `${translateUi(d.country)}・${translateUi(d.city)}`],
      [translateUi("最佳季節"), (d) => translateUi(d.bestSeason) || "—"],
      [translateUi("適合月份"), (d) => (d.months?.length ? translateUi("@0@ 月", [[...d.months].sort((a, b) => a - b).join(locale === "en" ? ", " : "、")]) : "—")],
      [translateUi("建議天數"), (d) => daysRange(d.days) ?? "—"],
      [translateUi("預算等級"), (d) => (d.budget ? labelOf(BUDGET_LEVELS, d.budget) : "—")],
      [translateUi("旅遊主題"), (d) => (d.categories ?? []).map((c) => labelOf(CATEGORIES, c)).join(locale === "en" ? ", " : "、") || "—"],
      [translateUi("適合族群"), (d) => (d.audiences ?? []).map((a) => labelOf(AUDIENCES, a)).join(locale === "en" ? ", " : "、") || "—"],
      [translateUi("特色標籤"), (d) => (d.tags ?? []).map((tag) => translateUi(tag)).join(locale === "en" ? ", " : "、") || "—"],
      [translateUi("必吃美食"), (d) => (d.foods ?? []).map((food) => translateUi(food)).join(locale === "en" ? ", " : "、") || translateUi("資料庫無資料")],
    ];
    mount(
      body,
      h("div", { style: { display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" } }, addSelect, h("button", { class: "btn btn-ghost", type: "button", onClick: () => store.update("compare", []) }, translateUi("清除全部"))),
      h("div", { class: "compare-table-wrap" },
        h("table", { class: "compare-table" },
          h("caption", { class: "sr-only" }, translateUi("目的地比較表")),
          h("thead", null, h("tr", null, h("th", { scope: "col" }, h("span", { class: "sr-only" }, translateUi("項目"))), items.map((d) =>
            h("th", { scope: "col" },
              h("div", { class: "c-img" }, img({ src: d.image?.url, alt: translateUi("@0@ 的照片", [translateUi(d.name)]), fallbackText: translateUi(d.name) })),
              h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, h("a", { href: `#/destination/${encodeURIComponent(d.id)}`, style: { fontSize: "1.0625rem", fontWeight: 700 } }, translateUi(d.name)), h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("移除 @0@", [translateUi(d.name)]), onClick: () => store.toggleCompare(d.id) }, icon("x"))),
            ),
          ))),
          h("tbody", null,
            rows.map(([label, fn]) => h("tr", null, h("th", { scope: "row" }, label), items.map((d) => h("td", null, fn(d))))),
            h("tr", null, h("th", { scope: "row" }, translateUi("規劃")), items.map((d) => h("td", null, h("a", { class: "btn btn-accent btn-sm", href: planAiHref(d) }, icon("sparkles"), translateUi("請 AI 規劃"))))),
          ),
        ),
      ),
      h("p", { class: "xs muted", style: { marginTop: "8px" } }, h("span", { class: "src db" }, translateUi("資料庫")), translateUi(" 比較內容皆來自景點資料庫")),
    );
  }
}
