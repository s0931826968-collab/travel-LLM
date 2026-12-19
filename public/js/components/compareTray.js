import { h, icon, mount } from "../core/dom.js";
import { store } from "../core/store.js";

/** 畫面右下角的「比較」浮動列 */
export function initCompareTray() {
  const root = document.getElementById("compare-tray-root");
  const render = () => {
    const n = store.get().compare.length;
    if (!n) return root.replaceChildren();
    mount(
      root,
      h("div", { class: "compare-tray", role: "region", "aria-label": "目的地比較" },
        icon("columns-3"),
        h("span", null, `已選 ${n} / 3 個目的地`),
        h("a", { class: "btn btn-accent btn-sm", href: "#/compare" }, "開始比較"),
        h("button", { class: "icon-btn sm", type: "button", style: { color: "inherit" }, "aria-label": "清除比較", onClick: () => store.update("compare", []) }, icon("x")),
      ),
    );
  };
  store.subscribe((k) => (k === "compare" || k === "*") && render());
  render();
}
