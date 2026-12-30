import { translateUi } from "../core/i18n.js";
import { icon, refreshIcons } from "../core/dom.js";
import { onRouteChange } from "../core/router.js";
import { store } from "../core/store.js";
import { initNavSearch, openSearch } from "./searchModal.js";

const ROUTE_TO_NAV = { home: "home", explore: "explore", destination: "explore", planner: "planner", trips: "trips", share: "trips", favorites: "favorites", quiz: "quiz", compare: "compare", account: "account" };

export function initNavbar() {
  const nav = document.getElementById("navbar");
  const drawer = document.getElementById("drawer");
  const burger = document.getElementById("open-drawer");
  const themeBtn = document.getElementById("theme-toggle");

  // 捲動時加上背景與陰影
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 24);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // 手機選單
  const setDrawer = (open) => {
    drawer.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", String(!open));
    burger.setAttribute("aria-expanded", String(open));
    document.body.style.overflow = open ? "hidden" : "";
    if (open) drawer.querySelector(".nav-link")?.focus();
  };
  burger.addEventListener("click", () => setDrawer(true));
  drawer.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target.closest("a")) setDrawer(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drawer.classList.contains("open")) {
      setDrawer(false);
      burger.focus();
    }
  });

  // 深色模式
  const applyTheme = () => {
    const t = document.documentElement.dataset.theme;
    themeBtn.setAttribute("aria-pressed", String(t === "dark"));
    themeBtn.setAttribute("aria-label", t === "dark" ? translateUi("切換成淺色模式") : translateUi("切換成深色模式"));
    themeBtn.replaceChildren(icon(t === "dark" ? "sun" : "moon"));
    refreshIcons(themeBtn);
  };
  themeBtn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    store.update("theme", next);
    applyTheme();
  });
  applyTheme();

  // 搜尋
  // 搜尋：寬螢幕直接用導覽列的搜尋框，窄螢幕點放大鏡開啟搜尋對話框
  const navSearch = initNavSearch(document.getElementById("nav-search-slot"));
  document.getElementById("open-search").addEventListener("click", () => openSearch());
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      if (!navSearch.focus()) openSearch();
    }
  });

  // 目前頁面高亮
  onRouteChange((cur) => {
    const active = ROUTE_TO_NAV[cur.name];
    document.querySelectorAll("[data-route]").forEach((a) => {
      if (a.dataset.route === active) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    document.body.className = `route-${cur.name}`;
    onScroll();
  });
}
