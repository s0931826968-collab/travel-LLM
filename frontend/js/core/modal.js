import { translateUi } from "./i18n.js";
import { h, icon, refreshIcons } from "./dom.js";

/**
 * 開啟對話框（使用原生 <dialog>，內建焦點鎖定與 Esc 關閉）
 * @param {{title: string, body: Node|Node[], footer?: (close: Function) => Node[], wide?: boolean, onClose?: Function}} o
 */
export function openModal({ title, body, footer, wide = false, onClose }) {
  const dialog = h("dialog", { class: `modal${wide ? " wide" : ""}`, "aria-label": title });
  const close = () => dialog.close();
  dialog.append(
    h("div", { class: "modal-head" }, h("h2", null, title), h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("關閉"), onClick: close }, icon("x"))),
    h("div", { class: "modal-body" }, body),
    footer ? h("div", { class: "modal-foot" }, footer(close)) : null,
  );
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close(); // 點背景關閉
  });
  dialog.addEventListener("close", () => {
    onClose?.();
    dialog.remove();
  });
  document.body.appendChild(dialog);
  refreshIcons(dialog);
  dialog.showModal();
  return { dialog, close };
}

/** 確認對話框，回傳 Promise<boolean> */
export function confirmDialog({ title, message, confirmText = translateUi("確定"), danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title,
      body: h("p", null, message),
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, translateUi("取消")),
        h("button", { class: `btn ${danger ? "btn-danger" : "btn-primary"}`, type: "button", onClick: () => { result = true; close(); } }, confirmText),
      ],
      onClose: () => resolve(result),
    });
  });
}

/** 文字輸入對話框，回傳 Promise<string|null> */
export function promptDialog({ title, label, value = "", placeholder = "", confirmText = translateUi("確定") }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h("input", { class: "input", value, placeholder, maxlength: 60, "aria-label": label });
    const form = h("form", { class: "field", onSubmit: (e) => { e.preventDefault(); submit(); } }, h("label", null, label), input);
    let closeFn;
    const submit = () => {
      if (!input.value.trim()) return input.focus();
      result = input.value.trim();
      closeFn();
    };
    const { close } = openModal({
      title,
      body: form,
      footer: (c) => [h("button", { class: "btn", type: "button", onClick: c }, translateUi("取消")), h("button", { class: "btn btn-primary", type: "button", onClick: submit }, confirmText)],
      onClose: () => resolve(result),
    });
    closeFn = close;
    setTimeout(() => input.select(), 50);
  });
}
