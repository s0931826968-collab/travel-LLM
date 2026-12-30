import { translateUi, englishLabel } from "../core/i18n.js";
import { h, icon, img, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { placeOf } from "../../../shared/taxonomy.js";

/**
 * 全站搜尋。兩種外觀共用同一套搜尋邏輯：
 *  - 導覽列上的搜尋框（寬螢幕）：直接輸入，結果顯示在下拉清單
 *  - 搜尋對話框（窄螢幕點放大鏡，或任何時候按 / 、Ctrl+K）
 */

let destsPromise = null;
const loadDests = () => (destsPromise ??= api.destinations().catch((err) => { destsPromise = null; throw err; }));

/**
 * 把搜尋邏輯綁到一組輸入框與結果清單上
 * @param {HTMLInputElement} input
 * @param {HTMLElement} results
 * @param {{ onGo: () => void, idPrefix: string }} opts
 */
function bindSearch(input, results, { onGo, idPrefix }) {
  let items = [];
  let active = 0;
  let dests = [];
  let loadError = false;

  const go = (item) => {
    onGo();
    navigate(item.href);
  };
  /** 只更新反白，不重畫清單（滑鼠移動時用） */
  const setActive = (i) => {
    if (i === active) return;
    active = i;
    results.querySelectorAll('li[role="option"]').forEach((li, j) => li.setAttribute("aria-selected", String(j === i)));
    input.setAttribute("aria-activedescendant", `${idPrefix}-${i}`);
  };
  const render = () => {
    const raw = input.value.trim();
    const q = raw.toLowerCase();
    const matched = q
      ? dests.filter((d) => [d.name, d.city, d.country, placeOf(d.country).continent?.label, placeOf(d.country).region?.label, ...(d.tags ?? [])].flatMap((v) => [v, englishLabel(v)]).join(" ").toLowerCase().includes(q)).slice(0, 8)
      : dests.slice(0, 6);
    items = matched.map((d) => ({ href: `/destination/${encodeURIComponent(d.id)}`, d }));
    if (q) items.push({ href: `/planner?ask=${encodeURIComponent(raw)}`, ai: true });
    if (q) items.push({ href: `/explore?q=${encodeURIComponent(raw)}`, explore: true });
    active = Math.min(active, Math.max(0, items.length - 1));
    const sideIcon = (name) => h("span", { class: "thumb", style: { display: "grid", placeItems: "center", color: "var(--color-primary)" } }, icon(name));
    results.replaceChildren(
      ...items.map((it, i) =>
        h("li", { role: "option", "aria-selected": String(i === active), id: `${idPrefix}-${i}`, onMousemove: () => setActive(i) },
          h("a", { href: `#${it.href}`, tabindex: "-1", onMousedown: (e) => e.preventDefault(), onClick: (e) => { e.preventDefault(); go(it); } },
            it.d
              ? [h("span", { class: "thumb" }, img({ src: it.d.image?.url, alt: "", fallbackIcon: "mountain" })), h("span", null, h("b", { style: { display: "block", color: "var(--color-heading)" } }, translateUi(it.d.name)), h("span", { class: "xs muted" }, `${translateUi(it.d.country)}・${translateUi(it.d.city)}`))]
              : it.ai
                ? [sideIcon("sparkles"), h("span", null, translateUi("問 AI：「@0@」", [raw]))]
                : [sideIcon("map"), h("span", null, translateUi("在探索頁搜尋「@0@」", [raw]))],
          ),
        ),
      ),
    );
    if (loadError) results.replaceChildren(h("li", { class: "small", style: { padding: "12px", color: "var(--color-danger)" } }, translateUi("景點資料載入失敗")));
    else if (!items.length) results.append(h("li", { class: "muted small", style: { padding: "12px" } }, dests.length ? translateUi("輸入關鍵字開始搜尋") : translateUi("景點載入中…")));
    input.setAttribute("aria-activedescendant", items.length ? `${idPrefix}-${active}` : "");
    refreshIcons(results);
    results.querySelector('li[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  input.addEventListener("input", () => { active = 0; render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % Math.max(1, items.length); render(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = (active - 1 + items.length) % Math.max(1, items.length); render(); }
    else if (e.key === "Enter" && items[active] && !e.isComposing) { e.preventDefault(); go(items[active]); }
  });
  const load = () => loadDests().then((d) => { dests = d; loadError = false; render(); }).catch(() => { loadError = true; render(); });
  return { render, load };
}

/** 搜尋對話框 */
export function openSearch(initial = "") {
  if (document.querySelector("dialog.search-dialog")) return;
  const input = h("input", { type: "search", placeholder: translateUi("搜尋目的地、城市、國家或標籤…"), "aria-label": translateUi("搜尋"), autocomplete: "off", role: "combobox", "aria-expanded": "true", "aria-controls": "search-results" });
  input.value = initial;
  const results = h("ul", { class: "search-results", id: "search-results", role: "listbox" });
  const dialog = h("dialog", { class: "modal search-dialog", "aria-label": translateUi("搜尋") },
    h("div", { class: "search-input-wrap" }, icon("search"), input, h("span", { class: "kbd" }, "Esc")),
    results,
  );
  const s = bindSearch(input, results, { onGo: () => dialog.close(), idPrefix: "sr" });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.appendChild(dialog);
  refreshIcons(dialog);
  dialog.showModal();
  input.focus();
  s.render();
  s.load();
}

/**
 * 導覽列上的搜尋框
 * @param {HTMLElement} slot 放搜尋框的容器
 * @returns {{ focus: () => boolean }} focus：搜尋框目前看得到時聚焦並回傳 true
 */
export function initNavSearch(slot) {
  const input = h("input", { type: "search", placeholder: translateUi("搜尋景點、城市、國家…"), "aria-label": translateUi("搜尋景點"), autocomplete: "off", role: "combobox", "aria-expanded": "false", "aria-controls": "nav-search-results", "aria-autocomplete": "list" });
  const results = h("ul", { class: "search-results", id: "nav-search-results", role: "listbox" });
  const pop = h("div", { class: "nav-search-pop", hidden: true }, results);
  const box = h("div", { class: "nav-search", role: "search" }, icon("search"), input, h("span", { class: "kbd", "aria-hidden": "true" }, "/"), pop);
  slot.replaceChildren(box);
  refreshIcons(box);

  const setOpen = (open) => {
    pop.hidden = !open;
    input.setAttribute("aria-expanded", String(open));
    box.classList.toggle("open", open);
  };
  const s = bindSearch(input, results, {
    idPrefix: "nsr",
    onGo: () => { setOpen(false); input.value = ""; input.blur(); },
  });
  input.addEventListener("focus", () => { setOpen(true); s.render(); s.load(); });
  input.addEventListener("input", () => setOpen(true));
  input.addEventListener("blur", () => setOpen(false));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); input.blur(); }
  });
  box.addEventListener("mousedown", (e) => { if (e.target !== input) { e.preventDefault(); input.focus(); } });

  return {
    focus: () => {
      if (!box.offsetParent) return false; // 窄螢幕時搜尋框隱藏
      input.focus();
      input.select();
      return true;
    },
  };
}
