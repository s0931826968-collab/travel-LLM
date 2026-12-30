import { translateUi } from "./i18n.js";
/**
 * Hash 路由：#/explore?country=日本 → { name: "explore", params: {}, query: {country: "日本"} }
 * 使用 hash 不需要後端設定，重新整理也能停在同一頁。
 */
const routes = [];
let cleanup = null;
let current = null;
let navToken = 0;

/** @param {string} pattern 例如 "/destination/:id" */
export function route(name, pattern, loader) {
  const keys = [];
  const re = new RegExp(
    "^" + pattern.replace(/\//g, "\\/").replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "\\/?$",
  );
  routes.push({ name, re, keys, loader });
}

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = raw.split("?");
  const query = Object.fromEntries(new URLSearchParams(qs));
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      return { route: r, params, query, path };
    }
  }
  return { route: null, params: {}, query, path };
}

export function navigate(path, { replace = false } = {}) {
  const target = path.startsWith("#") ? path : `#${path}`;
  if (replace) {
    history.replaceState(null, "", target);
    render();
  } else if (location.hash === target) render();
  else location.hash = target;
}

/** 只更新網址的查詢參數，不重新渲染（用於保存篩選狀態） */
export function setQuery(query) {
  const { path } = parseHash();
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== "" && v != null)).toString();
  history.replaceState(null, "", `#${path}${qs ? "?" + qs : ""}`);
}

export function currentRoute() {
  return current;
}

let onChangeHandlers = [];
export function onRouteChange(fn) {
  onChangeHandlers.push(fn);
}

async function render() {
  const token = ++navToken;
  const app = document.getElementById("app");
  const parsed = parseHash();
  const name = parsed.route?.name ?? "notfound";
  if (typeof cleanup === "function") {
    try {
      cleanup();
    } catch (err) {
      console.error(err);
    }
  }
  cleanup = null;
  const prev = current;
  current = { name, ...parsed };
  onChangeHandlers.forEach((fn) => fn(current, prev));

  const loader = parsed.route?.loader ?? routes.find((r) => r.name === "notfound")?.loader;
  const page = document.createElement("div");
  page.className = "page";
  app.replaceChildren(page);
  try {
    const mod = await loader();
    if (token !== navToken) return; // 使用者已經切到別頁
    const done = (await mod.render(page, parsed.params, parsed.query)) ?? null;
    if (token !== navToken) {
      // 這一頁還在載入時使用者就離開了：立刻清理，不覆蓋新頁面的 cleanup
      if (typeof done === "function") done();
      return;
    }
    cleanup = done;
  } catch (err) {
    console.error(err);
    if (token === navToken) page.textContent = translateUi("頁面載入失敗，請重新整理再試一次。");
  }
  if (!prev || prev.path !== parsed.path) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

export function startRouter() {
  window.addEventListener("hashchange", render);
  render();
}
