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
          ? h("div", { class: "alert warn", role: "alert" }, icon("alert-triangle"), h("span", null, `依預估總花費 ${money(est.total)}，這趟旅程可能會超出預算 ${money(est.total - total)}。其中「預計還會花」是 AI 估算，可調整行程或請 AI 給省錢建議。`))
          : null,
        nearLimit
          ? h("div", { class: "alert warn", role: "status" }, icon("info"), h("span", null, `預算已使用 ${pct}%，只剩 ${money(remaining)}。`))
          : null,
        overview({ total, actual, remaining, pct, over, warn: nearLimit || projectedOver, est }),
        h("div", { class: "budget-stats" },
          h("div", { class: "stat" }, h("span", { class: "k" }, "實際支出・每人平均"), h("span", { class: "v" }, money(Math.round(actual / travelers))), h("span", { class: "f" }, `${money(actual)} ÷ ${travelers} 人`)),
          h("div", { class: "stat" }, h("span", { class: "k" }, "實際支出・每人每日"), h("span", { class: "v" }, money(Math.round(actual / travelers / days))), h("span", { class: "f" }, `${money(actual)} ÷ ${travelers} 人 ÷ ${days} 天`)),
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

        h("section", { class: "card card-pad", style: { display: "grid", gap: "12px" } },
          h("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, h("h3", { style: { fontSize: "1rem" } }, "花費分布"), h("span", { class: "xs muted" }, "實際支出＋還沒記錄的分類的 AI 估算")),
          estimateView(plan, est, travelers),
          h("button", { class: "btn", type: "button", onClick: () => askTips(trip, actual, est) }, icon("piggy-bank"), "請 AI 給我省錢建議"),
        ),
      ),
    );
  }

  /** 預算總覽：一行一行加減下來，每個數字都看得出怎麼來的 */
  function overview({ total, actual, remaining, pct, over, warn, est }) {
    const catList = (obj) => Object.entries(obj).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).map(([id, v]) => `${catOf(id).label} ${money(v)}`).join("、");
    const line = (sign, label, value, note, cls = "") =>
      h("li", { class: cls }, h("span", { class: "sign", "aria-hidden": "true" }, sign), h("span", { class: "lbl" }, label, note ? h("span", { class: "xs muted" }, note) : null), h("b", null, value));
    const diff = total != null ? total - est.total : null;
    return h("section", { class: "card card-pad budget-overview", "aria-label": "預算總覽" },
      h("h3", null, "預算總覽"),
      h("ul", { class: "ledger" },
        line("", "總預算", total != null ? money(total) : "未設定", total != null ? null : "在上方輸入總預算，就能看剩餘與是否超支"),
        line("−", "已記錄的實際支出", money(actual), actual ? catList(est.actualByCategory) : "還沒有記錄"),
        total != null ? line("=", "剩餘預算", money(remaining), null, `sub${over ? " over" : warn ? " warn" : ""}`) : null,
        total ? h("li", { class: "bar" }, h("div", { class: `progress${over ? " over" : warn ? " warn" : ""}`, role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": `預算已使用 ${pct}%` }, h("span", { style: { width: `${pct}%` } })), h("span", { class: "xs muted" }, `已使用 ${pct}%`)) : null,
        line("＋", "預計還會花", money(est.remainingTotal), est.remainingTotal ? `行程中還沒記錄的分類（AI 估算）：${catList(est.remaining)}` : "行程中沒有其他估算費用"),
        line("=", "預估總花費", money(est.total), "實際支出＋預計還會花", "total"),
        diff != null ? line("", diff < 0 ? "預估會超出預算" : "預估還有餘裕", money(Math.abs(diff)), null, diff < 0 ? "diff over" : "diff ok") : null,
      ),
    );
  }

  /** 花費分布：已記錄的算實際，其餘分類用 AI 估算；並列出沒算進去的部分 */
  function estimateView(plan, est, travelers) {
    const segs = BUDGET_CATEGORIES.map((c) => {
      const a = est.actualByCategory[c.id];
      return a != null ? { label: c.label, color: c.color, value: a, tag: "實際" } : { label: c.label, color: c.color, value: est.remaining[c.id] ?? 0, tag: "估算" };
    }).filter((x) => x.value > 0);
    const notes = [
      plan && !est.hasHotel && est.actualByCategory.lodging == null ? "住宿（行程裡沒有住宿項目，可在上方記錄實際住宿費用）" : null,
      est.actualByCategory.flight == null ? "機票" : null,
      est.unknown ? `${est.unknown} 個沒有費用估算的地點` : null,
    ].filter(Boolean);
    return [
      segs.length ? h("div", { class: "donut-wrap" }, donut(segs, "花費分布圖"), legend(segs)) : h("p", { class: "muted small" }, plan ? "目前沒有支出記錄，行程也沒有費用估算。" : "記錄支出或產生行程後會顯示。"),
      est.replaced.length ? h("p", { class: "xs muted" }, `${est.replaced.map((id) => catOf(id).label).join("、")}已有實際記錄，改用實際金額，不再加上 AI 估算。`) : null,
      plan && est.itemized ? h("p", { class: "xs muted" }, `AI 估算的算法：行程中每個地點的每人估算費用 × ${travelers} 人${est.hasHotel ? "（住宿以兩人一房計）" : ""}。`) : null,
      notes.length ? h("p", { class: "xs muted" }, "尚未包含：", notes.join("、"), "。") : null,
      plan?.estimatedBudget != null
        ? h("p", { class: "xs muted" }, `參考：AI 產生行程時對整趟旅程的粗估為 ${money(plan.estimatedBudget)}，可能已含住宿與交通等沒有逐項列出的費用，且不會隨人數變更重新計算。`)
        : null,
    ];
  }

  function legend(segs) {
    return h("ul", { class: "donut-legend" }, segs.map((s) => h("li", null, h("span", { class: "sw", style: { background: s.color } }), s.label, s.tag ? h("span", { class: `src ${s.tag === "實際" ? "db" : "ai"}` }, s.tag) : null, h("span", { class: "amt" }, money(s.value)))));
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
