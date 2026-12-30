import { translateUi } from "../core/i18n.js";
import { api } from "../core/api.js";
import { h, icon, mount } from "../core/dom.js";
import { navigate } from "../core/router.js";
import { newTrip, store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { errorState } from "../components/states.js";
import { Timeline } from "../components/timeline.js";
import { TravelMap, mapLegend } from "../components/travelMap.js";
import { shortDate } from "../lib/format.js";
import { displayDestination, displayTripTitle } from "../lib/tripTitle.js";
import { activityCount } from "../lib/trip.js";

/** 唯讀的分享行程頁。短網址有 id，向伺服器拿行程；長網址有 code，行程就在網址裡 */
export async function render(page, { id, code }) {
  const state = (el) => mount(page, h("div", { class: "container", style: { paddingTop: "48px" } }, el));
  let data;
  try {
    if (id) {
      state(h("div", { class: "state", role: "status" }, h("div", { class: "state-icon" }, icon("loader-circle", "spin")), h("h3", null, translateUi("正在載入分享的行程…"))));
      data = await api.share(id);
    } else {
      const { decodeTrip } = await import("../lib/share.js");
      data = await decodeTrip(code);
    }
  } catch (err) {
    // 連不上伺服器時連結可能是好的，讓使用者重試；其他情況代表連結本身有問題
    const temporary = id && err.status !== 404;
    state(errorState(temporary
      ? { title: translateUi("暫時無法載入行程"), message: err.message, onRetry: () => navigate(`/s/${id}`) }
      : { title: translateUi("分享連結無效"), message: translateUi("連結可能不完整或已經過期，請向分享者重新索取。") }));
    return;
  }
  const timelineEl = h("div");
  const mapEl = h("div", { class: "detail-map", "data-map-shell": "" });
  mount(
    page,
    h("div", { class: "container" },
      h("header", { class: "page-head page-head-row" },
        h("div", null, h("span", { class: "eyebrow" }, icon("share-2"), translateUi("分享的行程")), h("h1", { style: { fontSize: "var(--fs-h2)" } }, displayTripTitle(data)), h("p", null, translateUi("@0@・@1@ 天・@2@ 個地點@3@", [displayDestination(data.plan), data.plan.days.length, activityCount(data.plan), data.startDate ? `・${shortDate(data.startDate)} 出發` : ""]))),
        h("button", { class: "btn btn-accent", type: "button", onClick: copyToMine }, icon("plus"), translateUi("存到我的行程")),
      ),
      h("div", { class: "detail-layout share-layout" },
        timelineEl,
        h("div", { class: "detail-side" }, mapEl, mapLegend(data.plan)),
      ),
    ),
  );
  Timeline(timelineEl, { getPlan: () => data.plan, getStartDate: () => data.startDate, readOnly: true, onFocus: focusOnMap }).render();
  const map = new TravelMap(mapEl);
  map.setPlan(data.plan);
  return () => map.destroy();

  function focusOnMap(id) {
    map.focus(id);
    mapEl.scrollIntoView({ behavior: "smooth", block: "nearest" }); // 手機的地圖在行程上方，捲回去才看得到
  }

  function copyToMine() {
    const trip = store.saveTrip(newTrip({ name: data.name, startDate: data.startDate ?? null, travelers: data.travelers ?? 2, plan: structuredClone(data.plan) }));
    toast(translateUi("已存到我的行程"));
    navigate(`/planner?trip=${trip.id}`);
  }
}
