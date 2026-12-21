// 在載入 CSS 前套用深色模式，避免閃爍（獨立成檔：CSP 不允許行內 script）
(function () {
  try {
    var t = JSON.parse(localStorage.getItem("travel.v1") || "{}").theme;
    if (!t) t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    document.documentElement.dataset.theme = t;
  } catch {
    /* localStorage 無法使用時用預設主題 */
  }
})();
