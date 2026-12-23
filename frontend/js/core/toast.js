import { h, icon, refreshIcons } from "./dom.js";

/**
 * 顯示提示訊息
 * @param {string} message
 * @param {{type?: "success"|"error"|"info", action?: {label: string, onClick: Function}, duration?: number}} [opts]
 */
export function toast(message, { type = "success", action, duration = 3200 } = {}) {
  const region = document.getElementById("toasts");
  const iconName = type === "error" ? "alert-triangle" : type === "info" ? "info" : "check-circle-2";
  const el = h(
    "div",
    { class: `toast ${type}`, role: type === "error" ? "alert" : "status" },
    h("span", { class: "t-icon" }, icon(iconName)),
    h("span", null, message),
    action
      ? h("button", { class: "t-action", type: "button", onClick: () => { action.onClick(); dismiss(); } }, action.label)
      : null,
  );
  region.appendChild(el);
  refreshIcons(el);
  const dismiss = () => {
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
  };
  setTimeout(dismiss, duration);
  return dismiss;
}
