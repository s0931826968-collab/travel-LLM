import { translateUi } from "../core/i18n.js";
import { h, icon, mount } from "../core/dom.js";
import { emptyState } from "../components/states.js";

export function render(page) {
  mount(page, h("div", { class: "container", style: { paddingTop: "64px" } }, emptyState({ iconName: "map", title: translateUi("找不到這個頁面"), text: translateUi("連結可能已經失效，回首頁看看其他目的地吧。"), action: h("a", { class: "btn btn-primary", href: "#/" }, icon("home"), translateUi("回首頁")) })));
}
