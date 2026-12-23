/**
 * 輕量 DOM 工具：用 h() 建立元素，所有文字都走 textContent，避免 XSS。
 */

/**
 * @param {string} tag
 * @param {Record<string, any> | null} [props]
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === "class") el.className = Array.isArray(value) ? value.filter(Boolean).join(" ") : value;
      else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
      else if (key === "dataset") Object.assign(el.dataset, value);
      else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "html") throw new Error("不要用 html 屬性，請用 h() 建立子元素");
      else if (value === true) el.setAttribute(key, "");
      else if (key in el && typeof value !== "string" && key !== "list") el[key] = value;
      else el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child == null || child === false || child === true) continue;
    if (Array.isArray(child)) append(el, child);
    else if (child instanceof Node) el.appendChild(child);
    else el.appendChild(document.createTextNode(String(child)));
  }
}

/** Lucide 圖示佔位元素，render 後呼叫 refreshIcons() 轉成 SVG */
export function icon(name, cls = "") {
  const i = document.createElement("i");
  i.setAttribute("data-lucide", name);
  if (cls) i.className = cls;
  i.setAttribute("aria-hidden", "true");
  return i;
}

export function refreshIcons(root = document) {
  if (window.lucide) window.lucide.createIcons({ root, attrs: { "aria-hidden": "true" } });
}

/** 清空並放入新內容 */
export function mount(container, ...children) {
  container.replaceChildren();
  append(container, children);
  refreshIcons(container);
  return container;
}

/**
 * 圖片：lazy loading + 載入失敗時顯示漸層替代圖
 * @param {{src?: string|null, alt: string, fallbackText?: string, fallbackIcon?: string, eager?: boolean}} o
 */
export function img({ src, alt, fallbackText = "", fallbackIcon = "image-off", eager = false }) {
  const fallback = () =>
    h("div", { class: "img-fallback", role: "img", "aria-label": alt }, icon(fallbackIcon), fallbackText ? h("span", null, fallbackText) : null);
  if (!src) return fallback();
  const el = h("img", { src, alt, loading: eager ? "eager" : "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  el.addEventListener(
    "error",
    () => {
      const fb = fallback();
      el.replaceWith(fb);
      refreshIcons(fb);
    },
    { once: true },
  );
  return el;
}

/** 防抖 */
export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** 讓下拉選單可開關，點外面或按 Esc 關閉 */
export function setupMenu(menuEl) {
  const btn = menuEl.querySelector("[data-menu-toggle]");
  const close = () => {
    menuEl.classList.remove("open");
    btn?.setAttribute("aria-expanded", "false");
  };
  btn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !menuEl.classList.contains("open");
    document.querySelectorAll(".menu.open").forEach((m) => m.classList.remove("open"));
    menuEl.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", String(open));
  });
  menuEl.addEventListener("click", (e) => {
    if (e.target.closest(".menu-item")) close();
  });
  document.addEventListener("click", (e) => {
    if (!menuEl.contains(e.target)) close();
  });
  menuEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      close();
      btn?.focus();
    }
  });
  return close;
}
