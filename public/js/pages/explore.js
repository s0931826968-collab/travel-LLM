import { debounce, h, icon, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { navigate, setQuery } from "../core/router.js";
import { store } from "../core/store.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, SEASONS, labelOf } from "../../../shared/taxonomy.js";
import { DestinationCard } from "../components/destinationCard.js";
import { cardSkeletons, emptyState, errorState } from "../components/states.js";
import { TravelMap } from "../components/travelMap.js";
import { DAY_BUCKETS, SORTS, activeCount, applyFilters, facetCounts, filtersFromQuery, filtersToQuery, sortDests } from "../lib/filters.js";
import { recommendForUser } from "../lib/recommend.js";

const PAGE_SIZE = 9;
const SESSION_KEY = "explore.filters";

export async function render(page, _params, query) {
  // 沒有網址參數時，還原上次的篩選狀態
  if (!Object.keys(query).length) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
      if (saved && Object.keys(saved).length) query = saved;
    } catch {
      /* ignore */
    }
  }
  let f = filtersFromQuery(query);
  let view = query.view === "map" ? "map" : "list";
  let shown = PAGE_SIZE;
  let dests = [];
  let map = null;
  const month = new Date().getMonth() + 1;

  const searchInput = h("input", { class: "input", type: "search", placeholder: "搜尋景點、城市、標籤…", value: f.q, "aria-label": "關鍵字搜尋" });
  const sortSelect = h("select", { class: "select", "aria-label": "排序方式", style: { width: "auto" } }, SORTS.map((s) => h("option", { value: s.id, selected: s.id === f.sort }, s.label)));
  const countEl = h("p", { class: "small", "aria-live": "polite" });
  const activeEl = h("div", { class: "active-filters" });
  const results = h("div", null, h("div", { class: "grid-cards" }, cardSkeletons(6)));
  const filtersPanel = h("aside", { class: "filters", id: "filters", "aria-label": "篩選條件" });
  const backdrop = h("div", { class: "sheet-backdrop", hidden: true, onClick: () => toggleSheet(false) });
  const filterBtn = h("button", { class: "btn filter-open-btn", type: "button", "aria-controls": "filters", "aria-expanded": "false", onClick: () => toggleSheet(true) }, icon("sliders-horizontal"), "篩選");
  const viewBtns = {
    list: h("button", { type: "button", onClick: () => setView("list") }, icon("layout-grid"), "清單"),
    map: h("button", { type: "button", onClick: () => setView("map") }, icon("map"), "地圖"),
  };

  searchInput.addEventListener("input", debounce(() => update({ q: searchInput.value.trim() }), 250));
  sortSelect.addEventListener("change", () => update({ sort: sortSelect.value }));

  mount(
    page,
    h("div", { class: "container" },
      h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, "探索景點"), h("p", null, "用國家、季節、主題、預算等條件，找到最適合你的目的地。")),
      h("div", { class: "explore" },
        filtersPanel,
        h("div", null,
          h("div", { class: "results-bar" },
            h("div", { class: "search-box" }, icon("search"), searchInput),
            filterBtn,
            sortSelect,
            h("div", { class: "view-toggle", role: "group", "aria-label": "顯示方式" }, viewBtns.list, viewBtns.map),
          ),
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", marginBottom: "8px", flexWrap: "wrap" } }, countEl, h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: randomPick }, icon("shuffle"), "從結果中隨機推薦")),
          activeEl,
          results,
        ),
      ),
    ),
    backdrop,
  );

  await load();
  return () => map?.destroy();

  async function load() {
    try {
      dests = await api.destinations();
      draw();
    } catch (err) {
      mount(results, errorState({ message: err.message, onRetry: load }));
    }
  }

  function update(patch, { resetPage = true } = {}) {
    f = { ...f, ...patch };
    if (resetPage) shown = PAGE_SIZE;
    const q = { ...filtersToQuery(f), ...(view === "map" ? { view: "map" } : {}) };
    setQuery(q);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(q));
    draw();
  }

  function setView(v) {
    view = v;
    update({}, { resetPage: false });
  }

  function toggleSheet(open) {
    filtersPanel.classList.toggle("open", open);
    backdrop.hidden = !open;
    filterBtn.setAttribute("aria-expanded", String(open));
    document.body.style.overflow = open ? "hidden" : "";
    if (open) filtersPanel.querySelector("button, input")?.focus();
  }

  function toggleValue(key, value) {
    const set = new Set(f[key]);
    set.has(value) ? set.delete(value) : set.add(value);
    update({ [key]: [...set] });
  }

  function scoreFn() {
    const s = store.get();
    const { items } = recommendForUser(dests, { favorites: [], recent: s.recent.map((r) => r.id), prefs: s.prefs, month }, dests.length);
    const scores = new Map(items.map((x) => [x.dest.id, x.score]));
    return (d) => (scores.get(d.id) ?? 0) + (d.months?.includes(month) ? 1 : 0) + (store.isFavorite(d.id) ? 0.5 : 0);
  }

  function randomPick() {
    const list = applyFilters(dests, f);
    if (!list.length) return;
    navigate(`/destination/${encodeURIComponent(list[Math.floor(Math.random() * list.length)].id)}`);
  }

  function draw() {
    drawFilters();
    const list = sortDests(applyFilters(dests, f), f.sort, scoreFn());
    countEl.textContent = `找到 ${list.length} 個目的地`;
    drawActive();
    viewBtns.list.setAttribute("aria-pressed", String(view === "list"));
    viewBtns.map.setAttribute("aria-pressed", String(view === "map"));

    if (!list.length) {
      map?.destroy();
      map = null;
      mount(results, emptyState({ iconName: "search", title: "找不到符合條件的目的地", text: "試著減少一些篩選條件，或換個關鍵字。", action: h("button", { class: "btn btn-primary", type: "button", onClick: clearAll }, "清除全部條件") }));
      return;
    }
    if (view === "map") {
      if (!map || !results.contains(map.el)) {
        const el = h("div", { class: "explore-map", "data-map-shell": "" });
        mount(results, el, h("p", { class: "xs muted", style: { marginTop: "8px" } }, "座標來源：OpenStreetMap Nominatim。點選圖釘查看景點。"));
        map?.destroy();
        map = new TravelMap(el);
      }
      map.setDestinations(list);
      return;
    }
    map?.destroy();
    map = null;
    const grid = h("div", { class: "grid-cards" }, list.slice(0, shown).map((d) => DestinationCard(d)));
    mount(
      results,
      grid,
      shown < list.length
        ? h("div", { style: { display: "flex", justifyContent: "center", marginTop: "32px" } }, h("button", { class: "btn btn-lg", type: "button", onClick: () => { shown += PAGE_SIZE; draw(); } }, `載入更多（還有 ${list.length - shown} 個）`))
        : null,
    );
  }

  function drawActive() {
    const chips = [];
    const add = (label, onRemove) => chips.push(h("button", { class: "chip sm active", type: "button", "aria-label": `移除條件：${label}`, onClick: onRemove }, label, icon("x", "x")));
    if (f.q) add(`「${f.q}」`, () => { searchInput.value = ""; update({ q: "" }); });
    if (f.month) add(`${f.month} 月`, () => update({ month: "" }));
    const labelers = {
      countries: (v) => v,
      cities: (v) => v,
      seasons: (v) => labelOf(SEASONS, v),
      categories: (v) => labelOf(CATEGORIES, v),
      budgets: (v) => `預算${labelOf(BUDGET_LEVELS, v)}`,
      days: (v) => DAY_BUCKETS.find((b) => b.id === v)?.label ?? v,
      audiences: (v) => labelOf(AUDIENCES, v),
      tags: (v) => `#${v}`,
    };
    for (const [k, fn] of Object.entries(labelers)) for (const v of f[k]) add(fn(v), () => toggleValue(k, v));
    if (chips.length) chips.push(h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: clearAll }, "清除全部"));
    mount(activeEl, chips);
  }

  function clearAll() {
    searchInput.value = "";
    update({ ...filtersFromQuery({}), sort: f.sort });
  }

  function drawFilters() {
    const focusKey = filtersPanel.contains(document.activeElement) ? document.activeElement.dataset?.fk : null;
    const group = (title, content) => h("div", { class: "filter-group" }, h("h3", null, title), content);
    const checks = (key, options) =>
      h("div", null, options.map((o) =>
        h("label", { class: "checkbox" },
          h("input", { type: "checkbox", checked: f[key].includes(o.id), dataset: { fk: `${key}:${o.id}` }, onChange: () => toggleValue(key, o.id) }),
          o.label,
          h("span", { class: "count" }, String(o.count ?? 0)),
        ),
      ));
    const chips = (key, options) =>
      h("div", { class: "chips" }, options.map((o) =>
        h("button", { class: "chip sm", type: "button", "aria-pressed": String(f[key].includes(o.id)), dataset: { fk: `${key}:${o.id}` }, onClick: () => toggleValue(key, o.id) }, o.icon ? icon(o.icon) : null, o.label, o.count != null ? h("span", { class: "xs", style: { opacity: 0.75 } }, ` ${o.count}`) : null),
      ));

    const count = (key, valuesOf) => facetCounts(dests, f, key, valuesOf);
    const countries = count("countries", (d) => [d.country]);
    const cities = count("cities", (d) => [d.city]);
    const cats = count("categories", (d) => d.categories ?? []);
    const budgets = count("budgets", (d) => [d.budget]);
    const auds = count("audiences", (d) => d.audiences ?? []);
    const tags = count("tags", (d) => d.tags ?? []);
    const days = count("days", (d) => DAY_BUCKETS.filter((b) => d.days && d.days.min <= b.max && b.min <= d.days.max).map((b) => b.id));
    const seasons = count("seasons", (d) => SEASONS.filter((s) => s.months.some((m) => d.months?.includes(m))).map((s) => s.id));
    const allCountries = [...new Set(dests.map((d) => d.country))];
    const visibleCities = [...new Set(dests.filter((d) => !f.countries.length || f.countries.includes(d.country)).map((d) => d.city))];
    const topTags = [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([t]) => t);
    const selectedTags = f.tags.filter((t) => !topTags.includes(t));

    const monthSelect = h("select", { class: "select", "aria-label": "旅遊月份", dataset: { fk: "month" }, onChange: (e) => update({ month: e.target.value }) }, h("option", { value: "" }, "不限月份"), Array.from({ length: 12 }, (_, i) => h("option", { value: String(i + 1), selected: f.month === String(i + 1) }, `${i + 1} 月`)));

    mount(
      filtersPanel,
      h("div", { class: "filters-head" }, h("h2", { style: { fontSize: "1.125rem" } }, "篩選條件"), h("button", { class: "icon-btn", type: "button", "aria-label": "關閉篩選", onClick: () => toggleSheet(false) }, icon("x"))),
      group("國家", checks("countries", allCountries.map((c) => ({ id: c, label: c, count: countries.get(c) })))),
      group("城市", checks("cities", visibleCities.map((c) => ({ id: c, label: c, count: cities.get(c) })))),
      group("旅遊季節", chips("seasons", SEASONS.map((s) => ({ id: s.id, label: s.label, count: seasons.get(s.id) ?? 0 })))),
      group("旅遊月份", monthSelect),
      group("旅遊類型", chips("categories", CATEGORIES.map((c) => ({ ...c, count: cats.get(c.id) ?? 0 })))),
      group("預算範圍", checks("budgets", BUDGET_LEVELS.map((b) => ({ id: b.id, label: b.label, count: budgets.get(b.id) })))),
      group("建議天數", checks("days", DAY_BUCKETS.map((b) => ({ ...b, count: days.get(b.id) })))),
      group("適合族群", checks("audiences", AUDIENCES.map((a) => ({ ...a, count: auds.get(a.id) })))),
      group("景點標籤", chips("tags", [...selectedTags, ...topTags].map((t) => ({ id: t, label: `#${t}`, count: tags.get(t) ?? 0 })))),
      h("div", { style: { display: "flex", gap: "8px", position: "sticky", bottom: 0, background: "var(--color-surface)", paddingTop: "8px" } },
        h("button", { class: "btn btn-block", type: "button", onClick: clearAll, disabled: activeCount(f) === 0 }, "清除全部"),
        h("button", { class: "btn btn-primary btn-block filter-open-btn", type: "button", onClick: () => toggleSheet(false) }, `顯示結果`),
      ),
    );
    refreshIcons(filtersPanel);
    if (focusKey) filtersPanel.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus();
  }
}
