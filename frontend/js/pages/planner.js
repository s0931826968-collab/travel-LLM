import { translateUi } from "../core/i18n.js";
import { h, icon, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { openModal, promptDialog } from "../core/modal.js";
import { navigate, setQuery } from "../core/router.js";
import { newTrip, store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { BudgetCalculator } from "../components/budget.js";
import { AIChat } from "../components/chat.js";
import { Checklist } from "../components/checklist.js";
import { shareTrip } from "../components/shareTrip.js";
import { emptyState } from "../components/states.js";
import { Timeline } from "../components/timeline.js";
import { TravelMap, mapLegend } from "../components/travelMap.js";
import { WeatherWidget } from "../components/weather.js";
import { FEATURE_LABELS, allow } from "../components/featureGate.js";
import { can, lockedReason, onAccess } from "../core/access.js";
import { addDays, haversineKm, money, shortDate, toISODate } from "../lib/format.js";
import { displayDestination, displayTripTitle, generatedTripTitle } from "../lib/tripTitle.js";
import { activityCount, activityFromDestination, allActivities, emptyPlan, newActivity, projectTrip } from "../lib/trip.js";

const MAX_HISTORY = 50;

export async function render(page, _params, query) {
  const dests = await api.destinations().catch(() => []);
  const byId = new Map(dests.map((d) => [d.id, d]));

  /* ---------------- 行程狀態 ---------------- */
  let trip = query.trip ? store.getTrip(query.trip) : null;
  if (query.trip && !trip) toast(translateUi("找不到這個行程，已為你開啟新的規劃"), { type: "info" });
  let persisted = Boolean(trip);
  trip = trip ? structuredClone(trip) : newTrip({ name: translateUi("旅遊規劃 @0@", [shortDate(toISODate(new Date())).split("（")[0]]), autoName: true, travelers: Number(query.people) || 2, startDate: query.date || null });
  const request = { days: Number(query.days) || undefined, budget: Number(query.budget) || undefined };
  const undoStack = [];
  const redoStack = [];
  let pendingDayRegen = null;
  let geocoding = false;
  let disposed = false;

  const destOf = () => (trip.plan?.destinationId ? byId.get(trip.plan.destinationId) : null);

  function save({ silent = true } = {}) {
    if (!trip.plan && !trip.messages.length) return;
    trip = store.saveTrip(trip);
    if (!persisted) {
      persisted = true;
      setQuery({ trip: trip.id });
    }
    saveState.replaceChildren(icon("check"), translateUi("已自動儲存"));
    refreshIcons(saveState);
    if (!silent) toast(translateUi("行程已儲存"));
  }

  function snapshot() {
    return JSON.stringify(trip.plan);
  }
  function pushHistory() {
    undoStack.push(snapshot());
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    trip.plan = JSON.parse(undoStack.pop());
    save();
    renderAll();
    toast(translateUi("已復原"), { type: "info" });
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    trip.plan = JSON.parse(redoStack.pop());
    save();
    renderAll();
    toast(translateUi("已重做"), { type: "info" });
  }

  /** 修改行程：自動記錄 Undo、儲存、同步更新時間軸／地圖／預算 */
  function mutate(fn, label) {
    if (!trip.plan) return;
    pushHistory();
    const p = structuredClone(trip.plan);
    fn(p);
    p.duration = p.days.length;
    trip.plan = p;
    save();
    renderAll();
    if (label) toast(label, { type: "info", action: { label: translateUi("復原"), onClick: undo } });
    geocodeMissing();
  }

  /* ---------------- 版面 ---------------- */
  const saveState = h("span", { class: "save-state", "aria-live": "polite" });
  const summaryEl = h("div", { class: "planner-summary" });
  const chatEl = h("div", { class: "col-body", style: { padding: 0 } });
  const chatHead = h("div", { class: "col-head" });
  const centerTabs = h("div", { class: "tabs center-tabs", role: "tablist", "aria-label": translateUi("行程內容") });
  const panels = {
    itinerary: h("div", { class: "tab-panel", dataset: { panel: "itinerary" }, role: "tabpanel" }),
    budget: h("div", { class: "tab-panel", dataset: { panel: "budget" }, role: "tabpanel", hidden: true }),
    checklist: h("div", { class: "tab-panel", dataset: { panel: "checklist" }, role: "tabpanel", hidden: true }),
  };
  const mapEl = h("div", { class: "planner-map" });
  const printTitle = h("div", { class: "print-only" });
  const mapStatus = h("div", { class: "map-status", hidden: true, role: "status" });
  const legendSlot = h("div");
  const cols = h("div", { class: "planner-cols" });
  const colChat = h("section", { class: "planner-col col-chat", "aria-label": translateUi("AI 旅遊助理") }, chatHead, chatEl);
  const colCenter = h("section", { class: "planner-col col-center", "aria-label": translateUi("每日行程") },
    h("div", { class: "col-head" }, centerTabs),
    h("div", { class: "col-body" }, printTitle, panels.itinerary, panels.budget, panels.checklist),
  );
  const colMap = h("section", { class: "planner-col col-map", "aria-label": translateUi("旅遊地圖"), "data-map-shell": "" }, mapEl, mapStatus, legendSlot);
  cols.append(colChat, colCenter, colMap);
  const mobileTabs = h("div", { class: "planner-mobile-tabs" });

  mount(page, h("div", { class: "planner" }, summaryEl, mobileTabs, cols));

  /* ---------------- 元件 ---------------- */
  const map = new TravelMap(mapEl, { onSelect: (id) => timeline.highlight(id) });
  // 從地圖加入地點：點地圖查 OpenStreetMap 地名，或點資料庫景點圖釘
  map.enableAddFromMap({
    dayCount: () => trip.plan?.days.length ?? 0,
    reverse: (lat, lng) => api.reverseGeocode(lat, lng),
    add: (place, day) => {
      const act = place.destination
        ? activityFromDestination(place.destination)
        : newActivity({ name: place.name, latitude: place.lat, longitude: place.lng, geoSource: place.source, note: place.displayName ? translateUi("地址：@0@", [place.displayName]) : "" });
      mutate((p) => p.days[day - 1].activities.push(act), translateUi("已把「@0@」加入 Day @1@", [place.name, day]));
    },
  });
  map.onTileError = () => {
    if (!mapStatus.dataset.tileErr) {
      mapStatus.dataset.tileErr = "1";
      showStatus(translateUi("地圖圖磚載入失敗，請檢查網路連線"));
    }
  };
  const timeline = Timeline(panels.itinerary, {
    getPlan: () => trip.plan,
    getStartDate: () => trip.startDate,
    mutate,
    onFocus: (id) => {
      setMobileTab("map");
      if (!map.focus(id)) toast(translateUi("這個地點還沒有地圖座標"), { type: "info" });
    },
    onRegenerateDay: (day) => {
      pendingDayRegen = day;
      setMobileTab("chat");
      chat.send(translateUi("重新規劃 Day @0@", [day]), { mode: "plan", instruction: `只重新規劃 Day ${day}（可以換成不同的景點與餐廳），其他天的內容必須完全保持不變。` });
    },
    getDestinations: () => dests,
    getFavorites: () => store.get().favorites,
  });
  const budget = BudgetCalculator(panels.budget, { getTrip: () => trip, updateTrip: (fn) => { fn(trip); save(); renderSummary(); } });
  const checklist = Checklist(panels.checklist, { getTrip: () => trip, updateTrip: (fn) => { fn(trip); save(); }, getDestination: destOf });

  const chat = AIChat(chatEl, {
    getMessages: () => trip.messages,
    setMessages: (msgs) => {
      trip.messages = msgs.slice(-60);
      save();
    },
    hasPlan: () => Boolean(trip.plan && activityCount(trip.plan)),
    getTrip: () =>
      trip.plan
        ? { destination: trip.plan.destination.slice(0, 200), outline: trip.plan.days.map((d) => `Day ${d.day} ${d.activities.map((a) => a.name).join("、")}`).join("；").slice(0, 3000) }
        : null,
    linkify: (name) => {
      const d = dests.find((x) => x.name === name || x.city === name);
      return d ? `#/destination/${encodeURIComponent(d.id)}` : null;
    },
    history: () =>
      store
        .get()
        .trips.filter((t) => t.id !== trip.id && t.messages?.length)
        .map((t) => ({ title: displayTripTitle(t, byId.get(t.plan?.destinationId)), href: `#/planner?trip=${t.id}`, count: t.messages.length })),
    onPlan,
  });

  async function onPlan(text, instruction) {
    const hasPlan = Boolean(trip.plan && activityCount(trip.plan));
    const body = {
      request: text,
      travelers: trip.travelers,
      ...(request.days && !hasPlan ? { days: request.days } : {}),
      ...(request.budget ? { budget: request.budget } : trip.budget?.total ? { budget: trip.budget.total } : {}),
      ...(trip.startDate ? { startDate: trip.startDate } : {}),
    };
    if (hasPlan) {
      body.currentPlan = trip.plan;
      body.instruction = instruction || text;
    }
    const dayRegen = pendingDayRegen;
    pendingDayRegen = null;
    // 只讓 AI 產生這一天，比整份重做快，也省 token
    if (dayRegen && hasPlan) body.regenerateDay = dayRegen;
    showStatus(hasPlan ? translateUi("AI 正在調整行程…") : translateUi("AI 正在規劃行程…"), true);
    let res;
    try {
      res = await api.plan(body);
    } finally {
      hideStatus();
    }
    if (!res.plan) {
      return { content: res.text ? translateUi("抱歉，這次沒能整理成行程格式，以下是 AI 的文字回答：\n\n@0@", [res.text]) : translateUi("抱歉，這次沒有產生行程，請換個說法再試一次。"), sources: res.sources };
    }
    pushHistory();
    let next = res.plan;
    if (dayRegen && trip.plan?.days?.[dayRegen - 1] && next.days[dayRegen - 1]) {
      // 只替換指定的那一天，其他天保持原樣
      const merged = structuredClone(trip.plan);
      merged.days[dayRegen - 1] = { ...next.days[dayRegen - 1], day: dayRegen };
      next = merged;
    }
    trip.plan = next;
    if (trip.autoName) trip.name = generatedTripTitle(next, byId.get(next.destinationId));
    if (!trip.startDate && body.startDate) trip.startDate = body.startDate;
    save();
    renderAll();
    setMobileTab("itinerary");
    geocodeMissing();
    const n = activityCount(next);
    const verb = dayRegen ? translateUi("重新規劃了 Day @0@", [dayRegen]) : hasPlan ? translateUi("更新了行程") : translateUi("規劃好【@0@】@1@ 天行程", [displayDestination(next, byId.get(next.destinationId)), next.days.length]);
    return {
      content: translateUi("已經@0@，共 @1@ 個地點。\n\n@2@\n\n可以在「每日行程」拖曳調整順序、編輯細節，或點下方的快捷按鈕請我修改。費用與交通時間是 AI 估算，出發前請再確認。", [verb, n, next.summary || ""]),
      sources: res.sources,
    };
  }

  /* ---------------- 地理編碼（逐一定位活動） ---------------- */
  async function geocodeMissing() {
    if (geocoding || !trip.plan) return;
    geocoding = true;
    try {
      let center = destOf()?.location ?? null;
      if (!center) {
        const known = allActivities(trip.plan).find((a) => a.latitude != null);
        if (known) center = { lat: known.latitude, lng: known.longitude };
      }
      if (!center && trip.plan.destination) {
        const r = await api.geocode(trip.plan.destination).catch(() => null);
        if (r) center = { lat: r.lat, lng: r.lng };
      }
      for (;;) {
        if (disposed) return;
        const todo = allActivities(trip.plan).filter((a) => a.latitude == null && a.geoSource !== "not_found");
        if (!todo.length) break;
        const total = allActivities(trip.plan).length;
        showStatus(translateUi("正在定位地點 @0@ / @1@…", [total - todo.length + 1, total]), true);
        const a = todo[0];
        let r = null;
        try {
          r = await api.geocode(a.name, center ?? undefined);
        } catch {
          showStatus(translateUi("地圖定位服務暫時無法使用"));
          return;
        }
        // 行程可能在等待時被修改，依 id 找回最新的活動
        const cur = trip.plan ? findById(a.id) : null;
        if (!cur) continue;
        if (r) Object.assign(cur, { latitude: r.lat, longitude: r.lng, geoSource: r.source });
        else cur.geoSource = "not_found";
        if (r && !center) center = { lat: r.lat, lng: r.lng };
        save();
        renderMap();
      }
      hideStatus();
      timeline.render();
    } finally {
      geocoding = false;
    }
  }
  function findById(id) {
    for (const d of trip.plan.days) for (const a of d.activities) if (a.id === id) return a;
    return null;
  }

  function showStatus(text, spinning = false) {
    mapStatus.hidden = false;
    mapStatus.replaceChildren(icon(spinning ? "loader-2" : "info"), text);
    refreshIcons(mapStatus);
  }
  function hideStatus() {
    mapStatus.hidden = true;
  }

  /* ---------------- Render ---------------- */
  function renderSummary() {
    const plan = trip.plan;
    const travelers = trip.travelers || 1;
    // 預估總花費：行程地點估算 × 目前人數，加上已記錄的機票、住宿等；都沒有時才用 AI 產生行程時的整體估算
    const proj = plan ? projectTrip(plan, travelers, trip.budget?.expenses ?? []) : null;
    const estimate = proj?.total || plan?.estimatedBudget || null;
    const dateInput = h("input", { type: "date", value: trip.startDate ?? "", "aria-label": translateUi("出發日期"), onChange: (e) => { trip.startDate = e.target.value || null; save(); renderAll(); } });
    const peopleSelect = h("select", { "aria-label": translateUi("旅遊人數"), onChange: (e) => { trip.travelers = Number(e.target.value); if (trip.plan) trip.plan.travelers = trip.travelers; save(); renderSummary(); budget.render(); } }, Array.from({ length: 20 }, (_, i) => h("option", { value: i + 1, selected: i + 1 === travelers }, translateUi("@0@ 人", [i + 1]))));
    peopleSelect.className = "";
    peopleSelect.style.cssText = "min-height:32px;padding:2px 8px;border-radius:8px;border:1px solid var(--color-border);background:var(--color-surface)";
    const end = trip.startDate && plan ? addDays(trip.startDate, plan.days.length - 1) : null;
    const btn = (iconName, label, onClick, opts = {}) => h("button", { class: `icon-btn sm${opts.cls ? " " + opts.cls : ""}`, type: "button", "aria-label": label, title: label, onClick, disabled: opts.disabled, "aria-pressed": opts.pressed }, icon(iconName));
    const loc = destOf()?.location;

    mount(
      summaryEl,
      h("div", { class: "title" },
        h("div", { style: { display: "flex", alignItems: "center", gap: "6px" } },
          h("h1", null, displayTripTitle(trip, destOf())),
          h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("重新命名行程"), title: translateUi("重新命名"), onClick: rename }, icon("pencil")),
        ),
        h("span", { class: "xs muted" }, plan ? translateUi("目的地：@0@", [displayDestination(plan, destOf())]) : translateUi("還沒有行程，先和 AI 聊聊想去哪裡吧"), " ", saveState),
      ),
      h("div", { class: "summary-stats" },
        h("div", null, icon("calendar"), dateInput, end ? h("span", { class: "muted" }, `～ ${shortDate(end)}`) : null),
        h("div", null, icon("sun"), h("b", null, plan ? translateUi("@0@ 天", [plan.days.length]) : "—")),
        h("div", null, icon("users"), peopleSelect),
        h("div", { title: translateUi("預估總花費：行程地點的 AI 估算 × 人數，加上已記錄的機票、住宿等支出。詳見「預算」分頁") }, icon("wallet"), h("b", null, estimate != null ? money(estimate) : "—"), h("span", { class: "src ai" }, translateUi("估算"))),
        h("div", null, icon("map-pin"), h("b", null, translateUi("@0@ 個地點", [plan ? activityCount(plan) : 0]))),
        loc ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => openModal({ title: translateUi("@0@ 天氣", [displayDestination(plan, destOf())]), body: WeatherWidget({ lat: loc.lat, lng: loc.lng, startDate: trip.startDate, days: plan.days.length }) }) }, icon("cloud-sun"), translateUi("天氣")) : null,
      ),
      h("div", { class: "planner-toolbar", role: "toolbar", "aria-label": translateUi("行程工具") },
        btn("undo-2", translateUi("復原（Ctrl+Z）"), undo, { disabled: !undoStack.length }),
        btn("redo-2", translateUi("重做（Ctrl+Y）"), redo, { disabled: !redoStack.length }),
        btn("save", translateUi("儲存行程"), () => save({ silent: false }), { disabled: !plan && !trip.messages.length }),
        btn("files", translateUi("複製行程"), duplicate, { disabled: !plan }),
        btn(can("pdf") ? "printer" : "lock", can("pdf") ? translateUi("匯出 PDF／列印") : lockedReason(`「${FEATURE_LABELS.pdf}」`), exportPdf, { disabled: !plan, cls: can("pdf") ? "" : "locked" }),
        btn(can("share") ? "share-2" : "lock", can("share") ? translateUi("分享行程") : lockedReason(`「${FEATURE_LABELS.share}」`), () => shareTrip(trip), { disabled: !plan, cls: can("share") ? "" : "locked" }),
        btn("panel-left-close", cols.classList.contains("no-chat") ? translateUi("顯示 AI 助理") : translateUi("收合 AI 助理"), () => toggleCol("no-chat"), { cls: "collapse-btn", pressed: String(cols.classList.contains("no-chat")) }),
        btn("panel-right-close", cols.classList.contains("no-map") ? translateUi("顯示地圖") : translateUi("收合地圖"), () => toggleCol("no-map"), { cls: "collapse-btn", pressed: String(cols.classList.contains("no-map")) }),
      ),
    );
    if (persisted) saveState.replaceChildren(icon("check"), translateUi("已自動儲存"));
    printTitle.replaceChildren(
      h("h1", { style: { fontSize: "1.5rem" } }, displayTripTitle(trip, destOf())),
      h("p", null, [plan ? translateUi("@0@・@1@ 天・@2@ 人", [displayDestination(plan, destOf()), plan.days.length, travelers]) : "", trip.startDate ? translateUi("・@0@ 出發", [shortDate(trip.startDate)]) : "", estimate != null ? translateUi("・預估總花費 @0@（AI 估算，僅供參考）", [money(estimate)]) : ""].join("")),
    );
    refreshIcons(summaryEl);
  }

  function renderItinerary() {
    if (!trip.plan) {
      mount(
        panels.itinerary,
        emptyState({
          iconName: "route",
          title: translateUi("還沒有行程"),
          text: translateUi("在左側告訴 AI 想去哪裡、玩幾天、預算多少，就會產生每日行程與地圖。也可以先建立空白行程自己排。"),
          action: h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "center" } },
            h("button", { class: "btn btn-primary", type: "button", onClick: () => { setMobileTab("chat"); chat.focus(); } }, icon("sparkles"), translateUi("和 AI 聊聊")),
            h("button", { class: "btn", type: "button", onClick: createBlank }, icon("plus"), translateUi("建立空白行程")),
          ),
        }),
      );
      return;
    }
    timeline.render();
  }

  function renderMap() {
    const plan = trip.plan;
    const dest = destOf();
    const center = dest?.location ?? (plan ? allActivities(plan).find((a) => a.latitude != null) : null);
    const c = center ? { lat: center.lat ?? center.latitude, lng: center.lng ?? center.longitude } : null;
    // 只有決定目的地（或已有行程）後，才顯示附近 300 公里內的資料庫景點當參考；還沒選地點時地圖不放圖釘
    const nearby = c ? dests.filter((d) => d.location && haversineKm(c, d.location) < 300) : [];
    map.setPlan(plan, { nearby, center: c });
    mount(legendSlot, mapLegend(plan, { hasPlace: Boolean(c), canAdd: Boolean(plan) }));
  }

  function renderAll() {
    renderSummary();
    renderItinerary();
    renderMap();
    budget.render();
    checklist.render();
    chat.refresh();
  }

  function renderTabs() {
    const tabs = [
      { id: "itinerary", label: translateUi("每日行程"), icon: "calendar-days" },
      { id: "budget", label: translateUi("預算"), icon: "wallet" },
      { id: "checklist", label: translateUi("行李清單"), icon: "luggage" },
    ];
    let active = "itinerary";
    const draw = () => {
      mount(centerTabs, tabs.map((t) => h("button", { class: "tab", type: "button", role: "tab", "aria-selected": String(t.id === active), onClick: () => { active = t.id; draw(); } }, icon(t.icon), t.label)));
      for (const [id, el] of Object.entries(panels)) el.hidden = id !== active;
    };
    draw();
  }

  let mobileTab = trip.plan ? "itinerary" : "chat";
  function setMobileTab(tab) {
    mobileTab = tab;
    const map_ = { chat: colChat, itinerary: colCenter, map: colMap };
    for (const [k, el] of Object.entries(map_)) el.classList.toggle("mobile-active", k === tab);
    mobileTabs.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    if (tab === "map") setTimeout(() => map.invalidate(), 30);
  }
  function renderMobileTabs() {
    const items = [
      { id: "chat", label: translateUi("AI 助理"), icon: "bot" },
      { id: "itinerary", label: translateUi("每日行程"), icon: "calendar-days" },
      { id: "map", label: translateUi("旅遊地圖"), icon: "map" },
    ];
    mount(mobileTabs, h("div", { class: "tabs", role: "tablist", "aria-label": translateUi("切換區塊") }, items.map((t) => h("button", { class: "tab", type: "button", role: "tab", dataset: { tab: t.id }, onClick: () => setMobileTab(t.id) }, icon(t.icon), t.label))));
    setMobileTab(mobileTab);
  }

  function toggleCol(cls) {
    cols.classList.toggle(cls);
    renderSummary();
    setTimeout(() => map.invalidate(), 50);
  }

  /* ---------------- 動作 ---------------- */
  async function rename() {
    const name = await promptDialog({ title: translateUi("重新命名行程"), label: translateUi("行程名稱"), value: displayTripTitle(trip, destOf()) });
    if (!name || name === displayTripTitle(trip, destOf())) return;
    trip.name = name;
    trip.autoName = false;
    save();
    renderSummary();
  }
  function createBlank() {
    const daysSel = h("select", { class: "select", id: "blank-days" }, Array.from({ length: 14 }, (_, i) => h("option", { value: i + 1, selected: i === 2 }, translateUi("@0@ 天", [i + 1]))));
    const destSel = h("select", { class: "select", id: "blank-dest" }, h("option", { value: "" }, translateUi("自訂（之後再決定）")), dests.map((d) => h("option", { value: d.id }, translateUi(d.name))));
    openModal({
      title: translateUi("建立空白行程"),
      body: [h("div", { class: "field" }, h("label", { for: "blank-dest" }, translateUi("目的地")), destSel), h("div", { class: "field" }, h("label", { for: "blank-days" }, translateUi("天數")), daysSel)],
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, translateUi("取消")),
        h("button", { class: "btn btn-primary", type: "button", onClick: () => {
          const d = byId.get(destSel.value);
          pushHistory();
          trip.plan = emptyPlan({ destination: d?.name ?? translateUi("我的旅程"), destinationId: d?.id ?? null, days: Number(daysSel.value), travelers: trip.travelers });
          if (trip.autoName) trip.name = generatedTripTitle(trip.plan, destOf());
          save();
          renderAll();
          close();
        } }, translateUi("建立")),
      ],
    });
  }
  function duplicate() {
    save();
    const copy = store.duplicateTrip(trip.id);
    if (copy) {
      toast(translateUi("已複製為「@0@」", [copy.name]));
      navigate(`/planner?trip=${copy.id}`);
    }
  }
  function exportPdf() {
    if (!allow("pdf")) return;
    toast(translateUi("在列印視窗中選擇「另存為 PDF」即可匯出"), { type: "info" });
    setTimeout(() => window.print(), 300);
  }

  const onKey = (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if (typing || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); redo(); }
  };
  document.addEventListener("keydown", onKey);
  // 會員等級改變（登入、登出、後台調整）時更新工具列；不能匯出 PDF 時，連瀏覽器的列印也只印出說明
  const offAccess = onAccess(() => {
    document.documentElement.classList.toggle("print-locked", !can("pdf"));
    renderSummary();
  });

  /* ---------------- 初始化 ---------------- */
  mount(chatHead, h("h2", null, icon("bot"), translateUi("AI 旅遊助理")), h("div", { style: { display: "flex", gap: "2px" } }, chat.headerTools(), h("button", { class: "icon-btn sm collapse-btn", type: "button", "aria-label": translateUi("收合 AI 助理"), title: translateUi("收合"), onClick: () => toggleCol("no-chat") }, icon("panel-left-close"))));
  renderTabs();
  renderMobileTabs();
  renderAll();
  if (persisted) geocodeMissing();

  // 從首頁、景點頁帶過來的問題
  if (query.q && query.auto === "1") {
    setQuery(persisted ? { trip: trip.id } : {});
    chat.send(query.q, { mode: "plan" });
  } else if (query.ask) {
    setQuery(persisted ? { trip: trip.id } : {});
    setMobileTab("chat");
    chat.send(query.ask, { mode: "ask" });
  }

  return () => {
    disposed = true;
    chat.abort();
    map.destroy();
    document.removeEventListener("keydown", onKey);
    offAccess();
    document.documentElement.classList.remove("print-locked");
  };
}
