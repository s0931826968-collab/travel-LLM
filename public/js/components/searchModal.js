import { h, icon, img, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { placeOf } from "../../../shared/taxonomy.js";

/** 全站搜尋（導覽列的放大鏡，快捷鍵 / 或 Ctrl+K） */
export function openSearch() {
  if (document.querySelector("dialog.search-dialog")) return;
  const input = h("input", { type: "search", placeholder: "搜尋目的地、城市、國家或標籤…", "aria-label": "搜尋", autocomplete: "off", role: "combobox", "aria-expanded": "true", "aria-controls": "search-results" });
  const results = h("ul", { class: "search-results", id: "search-results", role: "listbox" });
  const dialog = h("dialog", { class: "modal search-dialog", "aria-label": "搜尋" },
    h("div", { class: "search-input-wrap" }, icon("search"), input, h("span", { class: "kbd" }, "Esc")),
    results,
  );
  let items = [];
  let active = 0;
  let dests = [];

  const go = (item) => {
    dialog.close();
    navigate(item.href);
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const matched = q
      ? dests.filter((d) => [d.name, d.city, d.country, placeOf(d.country).continent?.label, placeOf(d.country).region?.label, ...(d.tags ?? [])].join(" ").toLowerCase().includes(q)).slice(0, 8)
      : dests.slice(0, 6);
    items = matched.map((d) => ({ href: `/destination/${encodeURIComponent(d.id)}`, d }));
    if (q) items.push({ href: `/planner?ask=${encodeURIComponent(input.value.trim())}`, ai: true });
    if (q) items.push({ href: `/explore?q=${encodeURIComponent(input.value.trim())}`, explore: true });
    active = Math.min(active, Math.max(0, items.length - 1));
    results.replaceChildren(
      ...items.map((it, i) =>
        h("li", { role: "option", "aria-selected": String(i === active), id: `sr-${i}` },
          h("a", { href: `#${it.href}`, onClick: (e) => { e.preventDefault(); go(it); } },
            it.d
              ? [h("span", { class: "thumb" }, img({ src: it.d.image?.url, alt: "", fallbackIcon: "mountain" })), h("span", null, h("b", { style: { display: "block", color: "var(--color-heading)" } }, it.d.name), h("span", { class: "xs muted" }, `${it.d.country}・${it.d.city}`))]
              : it.ai
                ? [h("span", { class: "thumb", style: { display: "grid", placeItems: "center", color: "var(--color-primary)" } }, icon("sparkles")), h("span", null, `問 AI：「${input.value.trim()}」`)]
                : [h("span", { class: "thumb", style: { display: "grid", placeItems: "center", color: "var(--color-primary)" } }, icon("map")), h("span", null, `在探索頁搜尋「${input.value.trim()}」`)],
          ),
        ),
      ),
    );
    if (!items.length) results.append(h("li", { class: "muted small", style: { padding: "12px" } }, dests.length ? "輸入關鍵字開始搜尋" : "景點載入中…"));
    input.setAttribute("aria-activedescendant", items.length ? `sr-${active}` : "");
    refreshIcons(results);
  };
  input.addEventListener("input", () => { active = 0; render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % Math.max(1, items.length); render(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = (active - 1 + items.length) % Math.max(1, items.length); render(); }
    else if (e.key === "Enter" && items[active] && !e.isComposing) { e.preventDefault(); go(items[active]); }
  });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.appendChild(dialog);
  refreshIcons(dialog);
  dialog.showModal();
  input.focus();
  render();
  api.destinations().then((d) => { dests = d; render(); }).catch(() => {
    results.replaceChildren(h("li", { class: "small", style: { padding: "12px", color: "var(--color-danger)" } }, "景點資料載入失敗"));
  });
}
