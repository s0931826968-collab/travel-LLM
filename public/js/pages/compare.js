import { h, icon, img, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, labelOf, placeOf } from "../../../shared/taxonomy.js";
import { planAiHref } from "../components/destinationCard.js";
import { emptyState, errorState } from "../components/states.js";
import { daysRange } from "../lib/format.js";

export async function render(page) {
  const body = h("div");
  mount(page, h("div", { class: "container" }, h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, "目的地比較"), h("p", null, "最多同時比較 3 個目的地的預算、季節、特色與適合族群。")), body));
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
    const addSelect = h("select", { class: "select", style: { width: "auto" }, "aria-label": "加入比較的目的地", disabled: items.length >= 3, onChange: (e) => { if (e.target.value) store.toggleCompare(e.target.value); } },
      h("option", { value: "" }, items.length >= 3 ? "已達 3 個上限" : "＋ 加入目的地…"),
      dests.filter((d) => !ids.includes(d.id)).map((d) => h("option", { value: d.id }, d.name)),
    );
    if (!items.length) {
      mount(body, h("div", { style: { display: "flex", justifyContent: "center", marginBottom: "16px" } }, addSelect), emptyState({ iconName: "columns-3", title: "還沒有選擇要比較的目的地", text: "在景點卡片左上角點「比較」圖示，或從上方選單加入。" }));
      return;
    }
    const rows = [
      ["洲別・區域", (d) => { const p = placeOf(d.country); return p.continent ? `${p.continent.label}・${p.region.label}` : "—"; }],
      ["國家・城市", (d) => `${d.country}・${d.city}`],
      ["最佳季節", (d) => d.bestSeason || "—"],
      ["適合月份", (d) => (d.months?.length ? `${[...d.months].sort((a, b) => a - b).join("、")} 月` : "—")],
      ["建議天數", (d) => daysRange(d.days) ?? "—"],
      ["預算等級", (d) => (d.budget ? labelOf(BUDGET_LEVELS, d.budget) : "—")],
      ["旅遊主題", (d) => (d.categories ?? []).map((c) => labelOf(CATEGORIES, c)).join("、") || "—"],
      ["適合族群", (d) => (d.audiences ?? []).map((a) => labelOf(AUDIENCES, a)).join("、") || "—"],
      ["特色標籤", (d) => (d.tags ?? []).join("、") || "—"],
      ["必吃美食", (d) => (d.foods ?? []).join("、") || "資料庫無資料"],
    ];
    mount(
      body,
      h("div", { style: { display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" } }, addSelect, h("button", { class: "btn btn-ghost", type: "button", onClick: () => store.update("compare", []) }, "清除全部")),
      h("div", { class: "compare-table-wrap" },
        h("table", { class: "compare-table" },
          h("caption", { class: "sr-only" }, "目的地比較表"),
          h("thead", null, h("tr", null, h("th", { scope: "col" }, h("span", { class: "sr-only" }, "項目")), items.map((d) =>
            h("th", { scope: "col" },
              h("div", { class: "c-img" }, img({ src: d.image?.url, alt: `${d.name} 的照片`, fallbackText: d.name })),
              h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, h("a", { href: `#/destination/${encodeURIComponent(d.id)}`, style: { fontSize: "1.0625rem", fontWeight: 700 } }, d.name), h("button", { class: "icon-btn sm", type: "button", "aria-label": `移除 ${d.name}`, onClick: () => store.toggleCompare(d.id) }, icon("x"))),
            ),
          ))),
          h("tbody", null,
            rows.map(([label, fn]) => h("tr", null, h("th", { scope: "row" }, label), items.map((d) => h("td", null, fn(d))))),
            h("tr", null, h("th", { scope: "row" }, "規劃"), items.map((d) => h("td", null, h("a", { class: "btn btn-accent btn-sm", href: planAiHref(d) }, icon("sparkles"), "請 AI 規劃")))),
          ),
        ),
      ),
      h("p", { class: "xs muted", style: { marginTop: "8px" } }, h("span", { class: "src db" }, "資料庫"), " 比較內容皆來自景點資料庫"),
    );
  }
}
