import { h, icon, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { openModal } from "../core/modal.js";
import { uid } from "../core/store.js";
import { renderMarkdown } from "../lib/markdown.js";
import { money } from "../lib/format.js";
import { BUDGET_CATEGORIES, projectTrip } from "../lib/trip.js";

const catOf = (id) => BUDGET_CATEGORIES.find((c) => c.id === id) ?? BUDGET_CATEGORIES.at(-1);

/** SVG 甜甜圈圖 */
function donut(segments, label) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const R = 60;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 160 160");
  svg.setAttribute("width", "160");
  svg.setAttribute("height", "160");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  const bg = document.createElementNS(NS, "circle");
  Object.entries({ cx: 80, cy: 80, r: R, fill: "none", stroke: "var(--color-surface-2)", "stroke-width": 22 }).forEach(([k, v]) => bg.setAttribute(k, v));
  svg.appendChild(bg);
  for (const seg of segments) {
    if (!seg.value) continue;
    const len = (seg.value / total) * C;
    const c = document.createElementNS(NS, "circle");
    Object.entries({
      cx: 80, cy: 80, r: R, fill: "none", stroke: seg.color, "stroke-width": 22,
      "stroke-dasharray": `${len} ${C - len}`, "stroke-dashoffset": -offset, transform: "rotate(-90 80 80)",
    }).forEach(([k, v]) => c.setAttribute(k, v));
    const title = document.createElementNS(NS, "title");
    title.textContent = `${seg.label} ${money(seg.value)}`;
    c.appendChild(title);
    svg.appendChild(c);
    offset += len;
  }
  const t = document.createElementNS(NS, "text");
  Object.entries({ x: 80, y: 86, "text-anchor": "middle", "font-size": 15, "font-weight": 800, fill: "var(--color-heading)" }).forEach(([k, v]) => t.setAttribute(k, v));
  t.textContent = money(total);
  svg.appendChild(t);
  return svg;
}

/**
 * 旅遊預算管理
 * @param {HTMLElement} container
 * @param {{getTrip: () => any, updateTrip: (fn: (t: any) => void) => void}} o
 */
export function BudgetCalculator(container, o) {
  let editingId = null;

  function render() {
    const trip = o.getTrip();
    const plan = trip.plan;
    const travelers = trip.travelers || plan?.travelers || 1;
    const days = plan?.days?.length || 1;
    const budget = trip.budget ?? { total: null, expenses: [] };
    const actual = budget.expenses.reduce((s, e) => s + e.amount, 0);
    const est = projectTrip(plan, travelers, budget.expenses);
    const total = budget.total;
    const remaining = total != null ? total - actual : null;
    const pct = total ? Math.min(100, Math.round((actual / total) * 100)) : 0;
    const over = total != null && actual > total;
    // 快用完（實際支出達 90%）、或依預估總花費會超出預算時也要提醒
    const nearLimit = Boolean(total) && !over && actual >= total * 0.9;
    const projectedOver = Boolean(total) && !over && est.total > total;

    const totalInput = h("input", { class: "input", type: "number", min: 0, step: 1000, value: total ?? "", id: "bg-total", placeholder: "例如 30000", inputmode: "numeric" });
    totalInput.addEventListener("change", () => {
      const v = totalInput.value === "" ? null : Math.max(0, Math.round(Number(totalInput.value)));
      o.updateTrip((t) => (t.budget = { ...(t.budget ?? { expenses: [] }), total: v }));
      render();
    });

    const byCat = {};
    for (const e of budget.expenses) byCat[e.category] = (byCat[e.category] ?? 0) + e.amount;
    const segments = BUDGET_CATEGORIES.map((c) => ({ label: c.label, color: c.color, value: byCat[c.id] ?? 0 })).filter((s) => s.value > 0);

    const editing = budget.expenses.find((e) => e.id === editingId);
    const f = {
      category: h("select", { class: "select", id: "ex-cat" }, BUDGET_CATEGORIES.map((c) => h("option", { value: c.id, selected: editing?.category === c.id }, c.label))),
      label: h("input", { class: "input", id: "ex-label", maxlength: 40, placeholder: "例如：來回機票", value: editing?.label ?? "" }),
      amount: h("input", { class: "input", id: "ex-amt", type: "number", min: 0, step: 10, placeholder: "金額", required: true, inputmode: "numeric", value: editing?.amount ?? "" }),
    };
    const form = h(
      "form",
      {
        class: "expense-form",
        onSubmit: (e) => {
          e.preventDefault();
          const amount = Math.round(Number(f.amount.value));
          if (!f.amount.value || !(amount >= 0)) return f.amount.focus();
          const item = { id: editingId ?? uid("e"), category: f.category.value, label: f.label.value.trim() || catOf(f.category.value).label, amount, at: Date.now() };
          o.updateTrip((t) => {
            const list = t.budget?.expenses ?? [];
            t.budget = { ...(t.budget ?? {}), total: t.budget?.total ?? null, expenses: editingId ? list.map((x) => (x.id === editingId ? item : x)) : [...list, item] };
          });
          editingId = null;
          render();
        },
      },
      h("div", { class: "field" }, h("label", { for: "ex-cat" }, "分類"), f.category),
      h("div", { class: "field" }, h("label", { for: "ex-label" }, "項目"), f.label),
      h("div", { class: "field" }, h("label", { for: "ex-amt" }, "金額（TWD）"), f.amount),
      h("div", { style: { display: "flex", gap: "6px" } }, h("button", { class: "btn btn-primary", type: "submit" }, icon(editing ? "save" : "plus"), editing ? "更新" : "新增"), editing ? h("button", { class: "btn", type: "button", onClick: () => { editingId = null; render(); } }, "取消") : null),
    );

    mount(
      container,
      h(
        "div",
        { class: "budget" },
        h("div", { class: "field" }, h("label", { for: "bg-total" }, "總預算（新台幣 TWD）"), totalInput),
        over ? h("div", { class: "alert danger", role: "alert" }, icon("alert-triangle"), h("span", null, `實際支出已超出預算 ${money(actual - total)}！`)) : null,
        projectedOver
          ? h("div", { class: "alert warn", role: "alert" }, icon("alert-triangle"), h("span", null, `依預估總花費 ${money(est.total)}，這趟旅程可能會超出預算 ${money(est.total - total)}。還沒花的部分是 AI 估算，可參考下方明細調整行程，或請 AI 給省錢建議。`))
          : null,
        nearLimit
          ? h("div", { class: "alert warn", role: "status" }, icon("info"), h("span", null, `預算已使用 ${pct}%，只剩 ${money(remaining)}。`))
          : null,
        total ? h("div", null, h("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "var(--fs-xs)", marginBottom: "6px" } }, h("span", null, `已使用 ${pct}%`), h("span", { class: "muted" }, `${money(actual)} / ${money(total)}`)), h("div", { class: `progress${over ? " over" : nearLimit || projectedOver ? " warn" : ""}`, role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "預算使用進度" }, h("span", { style: { width: `${pct}%` } }))) : null,
        h(
          "div",
          { class: "budget-stats" },
          h("div", { class: "stat" }, h("span", { class: "k" }, "實際支出總額"), h("span", { class: "v" }, money(actual))),
          h("div", { class: `stat${over ? " over" : nearLimit || projectedOver ? " warn" : ""}` }, h("span", { class: "k" }, "剩餘預算"), h("span", { class: "v" }, remaining == null ? "未設定" : money(remaining)), projectedOver ? h("span", { class: "f" }, `依預估總花費，會不夠 ${money(est.total - total)}`) : null),
          h("div", { class: "stat" }, h("span", { class: "k" }, "每人平均"), h("span", { class: "v" }, money(Math.round(actual / travelers))), h("span", { class: "f" }, `實際支出 ÷ ${travelers} 人`)),
          h("div", { class: "stat" }, h("span", { class: "k" }, "每人每日"), h("span", { class: "v" }, money(Math.round(actual / travelers / days))), h("span", { class: "f" }, `實際支出 ÷ ${travelers} 人 ÷ ${days} 天`)),
        ),

        h("section", null,
          h("h3", { style: { fontSize: "1rem", marginBottom: "12px" } }, "實際支出"),
          form,
          budget.expenses.length
            ? h("ul", { class: "expense-list", style: { marginTop: "12px" } }, budget.expenses.map((e) =>
                h("li", null,
                  h("span", { class: "sw", style: { width: "10px", height: "10px", borderRadius: "3px", background: catOf(e.category).color } }),
                  h("span", null, e.label, h("span", { class: "xs muted" }, `　${catOf(e.category).label}`)),
                  h("span", { class: "amt" }, money(e.amount)),
                  h("button", { class: "icon-btn sm", type: "button", "aria-label": `編輯 ${e.label}`, onClick: () => { editingId = e.id; render(); } }, icon("pencil")),
                  h("button", { class: "icon-btn sm", type: "button", "aria-label": `刪除 ${e.label}`, onClick: () => { o.updateTrip((t) => (t.budget.expenses = t.budget.expenses.filter((x) => x.id !== e.id))); render(); } }, icon("trash-2")),
                )))
            : h("p", { class: "muted small", style: { marginTop: "12px" } }, "還沒有記錄任何支出。出發前可先記下機票、住宿等已付款項目。"),
        ),

        segments.length
          ? h("section", null, h("h3", { style: { fontSize: "1rem", marginBottom: "12px" } }, "支出分布"), h("div", { class: "donut-wrap" }, donut(segments, "實際支出分布圖"), legend(segments)))
          : null,

        h("section", { class: "card card-pad", style: { display: "grid", gap: "12px" } },
          h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, h("h3", { style: { fontSize: "1rem" } }, "預估總花費"), h("span", { class: "src ai" }, "AI 估算・僅供參考")),
          plan ? estimateView(plan, est, travelers) : h("p", { class: "muted small" }, "產生行程後會顯示估算。"),
          h("button", { class: "btn", type: "button", onClick: () => askTips(trip, actual, est) }, icon("piggy-bank"), "請 AI 給我省錢建議"),
        ),
      ),
    );
  }

  /** 預估總花費：逐項列出算了什麼、沒算什麼 */
  function estimateView(plan, est, travelers) {
    const estSegments = BUDGET_CATEGORIES.map((c) => ({ label: c.label, color: c.color, value: (est.byCategory[c.id] ?? 0) + (est.added[c.id] ?? 0) })).filter((x) => x.value > 0);
    const row = (label, value, note) => h("li", null, h("span", null, label, note ? h("span", { class: "xs muted" }, `　${note}`) : null), h("b", null, money(value)));
    const addedLabels = Object.entries(est.added).map(([id, v]) => [catOf(id).label, v]);
    const missing = [
      !est.hasHotel && !est.added.lodging ? "住宿（行程裡沒有住宿項目，可在上方記錄實際住宿費用）" : null,
      !est.byCategory.flight && !est.added.flight ? "機票" : null,
      est.unknown ? `${est.unknown} 個沒有費用估算的地點` : null,
    ].filter(Boolean);
    return [
      estSegments.length ? h("div", { class: "donut-wrap" }, donut(estSegments, "預估總花費分布圖"), legend(estSegments)) : h("p", { class: "muted small" }, "目前行程沒有費用估算。"),
      h("ul", { class: "estimate-rows" },
        row("行程地點估算", est.itemized, `每個地點的每人估算費用 × ${travelers} 人${est.hasHotel ? "（住宿以兩人一房計）" : ""}`),
        addedLabels.map(([label, v]) => row(`＋ 已記錄的${label}`, v, "行程估算沒有這一類，改用你記錄的實際金額")),
        h("li", { class: "total" }, h("span", null, "預估總花費"), h("b", null, money(est.total))),
      ),
      missing.length ? h("p", { class: "xs muted" }, "尚未包含：", missing.join("、"), "。") : null,
      plan.estimatedBudget != null
        ? h("p", { class: "xs muted" }, `參考：AI 產生行程時對整趟旅程的粗估為 ${money(plan.estimatedBudget)}，可能已含住宿與交通等沒有逐項列出的費用，且不會隨人數變更重新計算。`)
        : null,
    ];
  }

  function legend(segs) {
    return h("ul", { class: "donut-legend" }, segs.map((s) => h("li", null, h("span", { class: "sw", style: { background: s.color } }), s.label, h("span", { class: "amt" }, money(s.value)))));
  }

  function askTips(trip, actual, est) {
    const body = h("div", { "aria-live": "polite" }, h("span", { class: "typing-dots" }, h("span"), h("span"), h("span")));
    openModal({ title: "AI 省錢建議", body, footer: (close) => [h("button", { class: "btn", type: "button", onClick: close }, "關閉")] });
    const plan = trip.plan;
    const places = plan ? plan.days.map((d) => `Day ${d.day}：${d.activities.map((a) => a.name).join("、")}`).join("；") : "尚未規劃";
    const msg = `我要去${plan?.destination ?? "旅行"}，${trip.travelers} 人、${plan?.days.length ?? "?"} 天。總預算 ${trip.budget?.total ?? "未設定"} 元，目前實際支出 ${actual} 元，預估總花費 ${est.total} 元（行程地點估算 ${est.itemized} 元）。行程：${places}。請給我 5 個具體、可執行的省錢建議，用條列回答。`;
    api
      .chat({ message: msg.slice(0, 1900), history: [] }, { onDelta: (full) => body.replaceChildren(renderMarkdown(full)) })
      .then((r) => {
        body.replaceChildren(renderMarkdown(r.text), h("p", { class: "xs muted", style: { marginTop: "12px" } }, h("span", { class: "src ai" }, "AI 建議"), " 價格資訊請以官方公告為準"));
      })
      .catch((err) => body.replaceChildren(h("p", { class: "alert danger" }, err.message)));
  }

  return { render };
}
