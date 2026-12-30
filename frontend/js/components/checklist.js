import { translateUi } from "../core/i18n.js";
import { h, icon, mount } from "../core/dom.js";
import { uid } from "../core/store.js";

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

/** 依目的地主題產生建議清單（不包含已經在清單中的項目） */
export function suggestedItems(dest, existing = []) {
  const have = new Set(existing.map((x) => x.text));
  const extra = (dest?.categories ?? []).flatMap((c) => BY_CATEGORY[c] ?? []);
  return [...new Set([...BASE, ...extra])].filter((t) => !have.has(t));
}

/**
 * 行李清單
 * @param {HTMLElement} container
 * @param {{getTrip: () => any, updateTrip: (fn: (t: any) => void) => void, getDestination?: () => any}} o
 */
export function Checklist(container, o) {
  function render() {
    const items = o.getTrip().checklist ?? [];
    const done = items.filter((x) => x.done).length;
    const input = h("input", { class: "input", placeholder: translateUi("新增項目，例如：轉接頭"), maxlength: 60, "aria-label": translateUi("新增行李項目") });
    const suggestions = suggestedItems(o.getDestination?.(), items);
    const set = (fn) => {
      o.updateTrip((t) => (t.checklist = fn(t.checklist ?? [])));
      render();
    };
    // 列印／PDF 時接在行程後面另起一頁；清單是空的就不印
    container.classList.toggle("checklist-empty", !items.length);
    mount(
      container,
      h("div", { style: { display: "grid", gap: "16px" } },
        h("h2", { class: "print-only checklist-title" }, translateUi("行李清單"), h("span", null, translateUi("已準備 @0@ / @1@", [done, items.length]))),
        items.length ? h("div", { class: "no-print" }, h("div", { class: "small", style: { marginBottom: "6px" } }, translateUi("已準備 @0@ / @1@", [done, items.length])), h("div", { class: "progress" }, h("span", { style: { width: `${items.length ? (done / items.length) * 100 : 0}%` } }))) : null,
        h("form", { class: "no-print", style: { display: "flex", gap: "8px" }, onSubmit: (e) => { e.preventDefault(); const t = input.value.trim(); if (t) set((l) => [...l, { id: uid("c"), text: t, done: false }]); } }, input, h("button", { class: "btn btn-primary", type: "submit" }, icon("plus"), translateUi("新增"))),
        items.length
          ? h("ul", { class: "checklist" }, items.map((it) =>
              h("li", { class: it.done ? "done" : "" },
                h("input", { type: "checkbox", checked: it.done, id: `ck-${it.id}`, onChange: () => set((l) => l.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x))) }),
                h("label", { for: `ck-${it.id}`, style: { flex: 1, cursor: "pointer" } }, h("span", null, it.text)),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("刪除 @0@", [it.text]), onClick: () => set((l) => l.filter((x) => x.id !== it.id)) }, icon("x")),
              )))
          : h("p", { class: "muted small no-print" }, translateUi("清單是空的，可以從下方建議快速加入。")),
        suggestions.length
          ? h("div", { class: "no-print" },
              h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" } }, h("span", { class: "small", style: { fontWeight: 600 } }, translateUi("建議項目")), h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => set((l) => [...l, ...suggestions.map((t) => ({ id: uid("c"), text: t, done: false }))]) }, translateUi("全部加入"))),
              h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } }, suggestions.map((t) => h("button", { class: "chip sm", type: "button", onClick: () => set((l) => [...l, { id: uid("c"), text: t, done: false }]) }, icon("plus"), translateUi(t)))),
            )
          : null,
      ),
    );
  }
  return { render };
}
