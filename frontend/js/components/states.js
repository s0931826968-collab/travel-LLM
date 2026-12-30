import { translateUi } from "../core/i18n.js";
import { h, icon } from "../core/dom.js";

/** 空狀態 */
export function emptyState({ iconName = "compass", title, text = "", action = null }) {
  return h("div", { class: "state" }, h("div", { class: "state-icon" }, icon(iconName)), h("h3", null, title), text ? h("p", null, text) : null, action);
}

/** 錯誤狀態（附重試按鈕） */
export function errorState({ title = translateUi("載入失敗"), message = translateUi("請檢查網路連線後再試一次。"), onRetry }) {
  return h(
    "div",
    { class: "state error", role: "alert" },
    h("div", { class: "state-icon" }, icon("alert-triangle")),
    h("h3", null, title),
    h("p", null, message),
    onRetry ? h("button", { class: "btn", type: "button", onClick: onRetry }, icon("refresh-cw"), translateUi("重試")) : null,
  );
}

/** 卡片骨架 */
export function cardSkeletons(n = 4) {
  return Array.from({ length: n }, () =>
    h(
      "div",
      { class: "skel-card", "aria-hidden": "true" },
      h("div", { class: "skeleton media" }),
      h("div", { class: "skel-lines" }, h("div", { class: "skeleton skel-line", style: { width: "40%" } }), h("div", { class: "skeleton skel-line", style: { width: "75%", height: "18px" } }), h("div", { class: "skeleton skel-line", style: { width: "90%" } })),
    ),
  );
}
