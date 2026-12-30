import { translateUi } from "../core/i18n.js";
import { debounce, h, icon, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { navigate, setQuery } from "../core/router.js";
import { store } from "../core/store.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, CONTINENTS, REGIONS, SEASONS, TW_AREAS, cityKey, continentOf, labelOf as rawLabelOf, regionOf } from "../../../shared/taxonomy.js";
import { DestinationCard } from "../components/destinationCard.js";
import { cardSkeletons, emptyState, errorState } from "../components/states.js";
import { TravelMap } from "../components/travelMap.js";
import { DAY_BUCKETS, SORTS, activeCount, applyFilters, facetCounts, filtersFromQuery, filtersToQuery, sortDests } from "../lib/filters.js";
import { recommendForUser } from "../lib/recommend.js";

const labelOf = (list, id) => translateUi(rawLabelOf(list, id));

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

  const searchInput = h("input", { class: "input", type: "search", placeholder: translateUi("搜尋景點、城市、標籤…"), value: f.q, "aria-label": translateUi("關鍵字搜尋") });
  const sortSelect = h("select", { class: "select", "aria-label": translateUi("排序方式"), style: { width: "auto" } }, SORTS.map((s) => h("option", { value: s.id, selected: s.id === f.sort }, translateUi(s.label))));
  const countEl = h("p", { class: "small", "aria-live": "polite" });
  const activeEl = h("div", { class: "active-filters" });
  const continentTabs = h("div", { class: "continent-tabs", role: "group", "aria-label": translateUi("依洲別瀏覽") });
  const results = h("div", null, h("div", { class: "grid-cards" }, cardSkeletons(6)));
  const filtersPanel = h("aside", { class: "filters", id: "filters", "aria-label": translateUi("篩選條件") });
  const backdrop = h("div", { class: "sheet-backdrop", hidden: true, onClick: () => toggleSheet(false) });
  const filterBtn = h("button", { class: "btn filter-open-btn", type: "button", "aria-controls": "filters", "aria-expanded": "false", onClick: () => toggleSheet(true) }, icon("sliders-horizontal"), translateUi("篩選"));
  const viewBtns = {
    list: h("button", { type: "button", onClick: () => setView("list") }, icon("layout-grid"), translateUi("清單")),
    map: h("button", { type: "button", onClick: () => setView("map") }, icon("map"), translateUi("地圖")),
  };

  searchInput.addEventListener("input", debounce(() => update({ q: searchInput.value.trim() }), 250));
  sortSelect.addEventListener("change", () => update({ sort: sortSelect.value }));

  mount(
    page,
    h("div", { class: "container" },
      h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, translateUi("探索景點")), h("p", null, translateUi("依洲別、國家、季節、主題、預算等條件，找到最適合你的目的地。"))),
      h("div", { class: "explore" },
        filtersPanel,
        h("div", null,
          h("div", { class: "results-bar" },
            h("div", { class: "search-box" }, icon("search"), searchInput),
            filterBtn,
            sortSelect,
            h("div", { class: "view-toggle", role: "group", "aria-label": translateUi("顯示方式") }, viewBtns.list, viewBtns.map),
          ),
          continentTabs,
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", marginBottom: "8px", flexWrap: "wrap" } }, countEl, h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: randomPick }, icon("shuffle"), translateUi("從結果中隨機推薦"))),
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
    const next = { [key]: [...set] };
    // 取消國家時，一併移除該國的城市條件（城市選項只在勾選國家後顯示）
    if (key === "countries" && !set.has(value)) next.cities = f.cities.filter((c) => !citiesOf(value).includes(c));
    update(next);
  }

  /** 某國家在資料中出現過的城市（正規化後，台灣依北中南東離島排序） */
  function citiesOf(country) {
    const list = [...new Set(dests.filter((d) => d.country === country).map((d) => cityKey(d.city)).filter(Boolean))];
    const order = TW_AREAS.flatMap((a) => a.cities);
    const rank = (c) => (order.includes(c) ? order.indexOf(c) : 999);
    return list.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "zh-Hant"));
  }

  /** 一次勾選／取消一組城市（台灣的北部、中部…） */
  function toggleCities(list) {
    const all = list.every((c) => f.cities.includes(c));
    update({ cities: all ? f.cities.filter((c) => !list.includes(c)) : [...new Set([...f.cities, ...list])] });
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

  /** 切換洲別時，移除不屬於該洲的區域與國家條件 */
  function withContinents(ids) {
    const keepRegion = (rid) => !ids.length || ids.includes(REGIONS.find((x) => x.id === rid)?.continent);
    const keepCountry = (c) => !ids.length || ids.includes(continentOf(c));
    const countries = f.countries.filter(keepCountry);
    const keepCity = (city) => dests.some((d) => cityKey(d.city) === city && countries.includes(d.country));
    return { continents: ids, regions: f.regions.filter(keepRegion), countries, cities: f.cities.filter(keepCity) };
  }
  function setContinents(ids) {
    update(withContinents(ids));
  }

  function drawContinentTabs() {
    // 數字＝點下去實際會看到幾個（切換洲別會移除不屬於該洲的區域、國家條件）
    const countFor = (ids) => applyFilters(dests, { ...f, ...withContinents(ids) }).length;
    const counts = new Map(CONTINENTS.map((c) => [c.id, countFor([c.id])]));
    const total = countFor([]);
    const tab = (id, label, n, iconName) =>
      h("button", { class: "chip", type: "button", "aria-pressed": String(id ? f.continents.length === 1 && f.continents[0] === id : !f.continents.length), onClick: () => setContinents(id ? [id] : []) }, iconName ? icon(iconName) : null, label, h("span", { class: "xs", style: { opacity: 0.75 } }, ` ${n}`));
    mount(continentTabs, tab(null, translateUi("全部"), total, "globe"), CONTINENTS.map((c) => tab(c.id, translateUi(c.label), counts.get(c.id) ?? 0, c.icon)));
    refreshIcons(continentTabs);
  }

  function draw() {
    drawFilters();
    drawContinentTabs();
    const list = sortDests(applyFilters(dests, f), f.sort, scoreFn());
    countEl.textContent = translateUi("找到 @0@ 個目的地", [list.length]);
    drawActive();
    viewBtns.list.setAttribute("aria-pressed", String(view === "list"));
    viewBtns.map.setAttribute("aria-pressed", String(view === "map"));

    if (!list.length) {
      map?.destroy();
      map = null;
      mount(results, emptyState({ iconName: "search", title: translateUi("找不到符合條件的目的地"), text: translateUi("試著減少一些篩選條件，或換個關鍵字。"), action: h("button", { class: "btn btn-primary", type: "button", onClick: clearAll }, translateUi("清除全部條件")) }));
      return;
    }
    if (view === "map") {
      if (!map || !results.contains(map.el)) {
        const el = h("div", { class: "explore-map", "data-map-shell": "" });
        mount(results, el, h("p", { class: "xs muted", style: { marginTop: "8px" } }, translateUi("座標來源：OpenStreetMap Nominatim。點選圖釘查看景點。")));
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
        ? h("div", { style: { display: "flex", justifyContent: "center", marginTop: "32px" } }, h("button", { class: "btn btn-lg", type: "button", onClick: () => { shown += PAGE_SIZE; draw(); } }, translateUi("載入更多（還有 @0@ 個）", [list.length - shown])))
        : null,
    );
  }

  function drawActive() {
    const chips = [];
    const add = (label, onRemove) => chips.push(h("button", { class: "chip sm active", type: "button", "aria-label": translateUi("移除條件：@0@", [label]), onClick: onRemove }, label, icon("x", "x")));
    if (f.q) add(`「${f.q}」`, () => { searchInput.value = ""; update({ q: "" }); });
    if (f.month) add(translateUi("@0@ 月", [f.month]), () => update({ month: "" }));
    const labelers = {
      continents: (v) => labelOf(CONTINENTS, v),
      regions: (v) => labelOf(REGIONS, v),
      countries: (v) => translateUi(v),
      cities: (v) => translateUi(v),
      seasons: (v) => labelOf(SEASONS, v),
      categories: (v) => labelOf(CATEGORIES, v),
      budgets: (v) => translateUi("預算@0@", [labelOf(BUDGET_LEVELS, v)]),
      days: (v) => translateUi(DAY_BUCKETS.find((b) => b.id === v)?.label ?? v),
      audiences: (v) => labelOf(AUDIENCES, v),
      tags: (v) => `#${translateUi(v)}`,
    };
    for (const [k, fn] of Object.entries(labelers)) for (const v of f[k]) add(fn(v), () => toggleValue(k, v));
    if (chips.length) chips.push(h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: clearAll }, translateUi("清除全部")));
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
          translateUi(o.label),
          h("span", { class: "count" }, String(o.count ?? 0)),
        ),
      ));
    const chips = (key, options) =>
      h("div", { class: "chips" }, options.map((o) =>
        h("button", {
          class: `chip sm${o.implied && !f[key].includes(o.id) ? " implied" : ""}`,
          type: "button",
          "aria-pressed": String(f[key].includes(o.id)),
          title: o.implied && !f[key].includes(o.id) ? translateUi("已選國家所屬") : undefined,
          dataset: { fk: `${key}:${o.id}` },
          onClick: () => toggleValue(key, o.id),
        }, o.icon ? icon(o.icon) : null, translateUi(o.label), o.count != null ? h("span", { class: "xs", style: { opacity: 0.75 } }, ` ${o.count}`) : null),
      ));

    const count = (key, valuesOf) => facetCounts(dests, f, key, valuesOf);
    const countries = count("countries", (d) => [d.country]);
    const cities = count("cities", (d) => [cityKey(d.city)]);
    const cats = count("categories", (d) => d.categories ?? []);
    const budgets = count("budgets", (d) => [d.budget]);
    const auds = count("audiences", (d) => d.audiences ?? []);
    const tags = count("tags", (d) => d.tags ?? []);
    const days = count("days", (d) => DAY_BUCKETS.filter((b) => d.days && d.days.min <= b.max && b.min <= d.days.max).map((b) => b.id));
    const seasons = count("seasons", (d) => SEASONS.filter((s) => s.months.some((m) => d.months?.includes(m))).map((s) => s.id));
    const continents = count("continents", (d) => [continentOf(d.country)]);
    const regions = count("regions", (d) => [regionOf(d.country)]);
    // 依洲別、區域縮小可選的區域與國家
    const visibleRegions = REGIONS.filter((rg) => !f.continents.length || f.continents.includes(rg.continent));
    // 洲別、區域只顯示目前條件下還有結果的選項（已選的一定顯示）；已選國家所屬的洲別／區域標示出來
    const impliedContinents = new Set(f.countries.map(continentOf));
    const impliedRegions = new Set(f.countries.map(regionOf));
    const continentChips = CONTINENTS
      .map((c) => ({ id: c.id, label: c.label, icon: c.icon, count: continents.get(c.id) ?? 0, implied: impliedContinents.has(c.id) }))
      .filter((o) => o.count > 0 || f.continents.includes(o.id));
    const regionChips = visibleRegions
      .map((rg) => ({ id: rg.id, label: rg.label, count: regions.get(rg.id) ?? 0, implied: impliedRegions.has(rg.id) }))
      .filter((o) => o.count > 0 || f.regions.includes(o.id));
    const inScope = (c) => (!f.continents.length || f.continents.includes(continentOf(c))) && (!f.regions.length || f.regions.includes(regionOf(c)));
    const allCountries = [...new Set(dests.map((d) => d.country))].filter((c) => inScope(c) || f.countries.includes(c));
    const countryGroups = visibleRegions
      .map((rg) => ({ rg, list: allCountries.filter((c) => regionOf(c) === rg.id) }))
      .filter((g) => g.list.length);
    const otherCountries = allCountries.filter((c) => !regionOf(c));
    const topTags = [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([t]) => t);
    const selectedTags = f.tags.filter((t) => !topTags.includes(t));

    // 國家勾選後，在下方展開該國的城市；台灣再依北部、中部、南部、東部、離島分組，分區本身也可以整組勾選
    const cityChecks = (list) => checks("cities", list.map((c) => ({ id: c, label: c, count: cities.get(c) })));
    const areaBlock = (country, label, list) => {
      const selected = list.filter((c) => f.cities.includes(c)).length;
      const box = h("input", { type: "checkbox", checked: selected === list.length, dataset: { fk: `area:${country}:${label}` }, onChange: () => toggleCities(list) });
      box.indeterminate = selected > 0 && selected < list.length;
      return h("div", { class: "city-area" },
        h("label", { class: "checkbox city-area-head" }, box, translateUi(label), h("span", { class: "count" }, String(list.reduce((n, c) => n + (cities.get(c) ?? 0), 0)))),
        h("div", { class: "city-area-list" }, cityChecks(list)));
    };
    const citySection = (country) => {
      const list = citiesOf(country);
      if (!list.length) return null;
      let body;
      if (country === "台灣") {
        const areas = TW_AREAS.map((a) => ({ label: a.label, list: list.filter((c) => a.cities.includes(c)) })).filter((a) => a.list.length);
        const others = list.filter((c) => !TW_AREAS.some((a) => a.cities.includes(c)));
        if (others.length) areas.push({ label: translateUi("其他"), list: others });
        body = areas.map((a) => areaBlock(country, a.label, a.list));
      } else {
        body = cityChecks(list);
      }
      return h("div", { class: "city-nest", role: "group", "aria-label": `${country}的${country === "台灣" ? translateUi("縣市") : translateUi("城市")}` }, body);
    };
    const countryChecks = (list) => h("div", null, list.map((c) => [
      checks("countries", [{ id: c, label: c, count: countries.get(c) }]),
      f.countries.includes(c) ? citySection(c) : null,
    ]));

    const monthSelect = h("select", { class: "select", "aria-label": translateUi("旅遊月份"), dataset: { fk: "month" }, onChange: (e) => update({ month: e.target.value }) }, h("option", { value: "" }, translateUi("不限月份")), Array.from({ length: 12 }, (_, i) => h("option", { value: String(i + 1), selected: f.month === String(i + 1) }, translateUi("@0@ 月", [i + 1]))));

    mount(
      filtersPanel,
      h("div", { class: "filters-head" },
        h("h2", null, translateUi("篩選條件")),
        activeCount(f) ? h("button", { class: "btn btn-ghost btn-sm filters-clear", type: "button", onClick: clearAll }, icon("rotate-ccw"), translateUi("清除全部")) : null,
        h("button", { class: "icon-btn filters-close", type: "button", "aria-label": translateUi("關閉篩選"), onClick: () => toggleSheet(false) }, icon("x")),
      ),
      group(translateUi("洲別"), continentChips.length ? chips("continents", continentChips) : h("p", { class: "xs muted" }, translateUi("沒有符合目前條件的洲別"))),
      group(translateUi("區域"), regionChips.length ? chips("regions", regionChips) : h("p", { class: "xs muted" }, translateUi("沒有符合目前條件的區域"))),
      group(translateUi("國家"), h("div", null,
        countryGroups.map(({ rg, list }) => h("div", { class: "country-group" },
          countryGroups.length > 1 ? h("p", { class: "xs muted country-group-title" }, `${labelOf(CONTINENTS, rg.continent)}・${translateUi(rg.label)}`) : null,
          countryChecks(list),
        )),
        otherCountries.length ? countryChecks(otherCountries) : null,
        !f.countries.length ? h("p", { class: "xs muted", style: { marginTop: "6px" } }, translateUi("勾選國家後，可以再依城市篩選（台灣依縣市、分北中南東）")) : null,
      )),
      group(translateUi("旅遊季節"), chips("seasons", SEASONS.map((s) => ({ id: s.id, label: s.label, count: seasons.get(s.id) ?? 0 })))),
      group(translateUi("旅遊月份"), monthSelect),
      group(translateUi("旅遊類型"), chips("categories", CATEGORIES.map((c) => ({ ...c, count: cats.get(c.id) ?? 0 })))),
      group(translateUi("預算範圍"), checks("budgets", BUDGET_LEVELS.map((b) => ({ id: b.id, label: b.label, count: budgets.get(b.id) })))),
      group(translateUi("建議天數"), checks("days", DAY_BUCKETS.map((b) => ({ ...b, count: days.get(b.id) })))),
      group(translateUi("適合族群"), checks("audiences", AUDIENCES.map((a) => ({ ...a, count: auds.get(a.id) })))),
      group(translateUi("景點標籤"), chips("tags", [...selectedTags, ...topTags].map((t) => ({ id: t, label: `#${translateUi(t)}`, count: tags.get(t) ?? 0 })))),
      // 手機版篩選面板底部的操作列（桌機版隱藏，清除全部放在上方標題列）
      h("div", { class: "filters-foot" },
        h("button", { class: "btn btn-block", type: "button", onClick: clearAll, disabled: activeCount(f) === 0 }, translateUi("清除全部")),
        h("button", { class: "btn btn-primary btn-block", type: "button", onClick: () => toggleSheet(false) }, translateUi("顯示 @0@ 個結果", [applyFilters(dests, f).length])),
      ),
    );
    refreshIcons(filtersPanel);
    if (focusKey) filtersPanel.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus();
  }
}
