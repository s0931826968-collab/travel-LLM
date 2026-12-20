/**
 * 管理後台：系統狀態。緊急修復後用來確認「線上跑的是哪一版」，以及記憶體、維護模式、代理設定是否正常。
 */
import { h, icon, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { errorState } from "../components/states.js";

const REPO = "https://github.com/s0931826968-collab/travel-LLM";
const duration = (sec) => {
  const d = Math.floor(sec / 86400), hr = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return [d && `${d} 天`, hr && `${hr} 小時`, `${m} 分鐘`].filter(Boolean).join(" ");
};
/** 私有網段或本機位址：代表拿到的是代理伺服器的 IP，不是使用者的 */
const isPrivate = (ip = "") => /^(::ffff:)?(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$|^fc|^fd/i.test(ip);

export function SystemPanel() {
  const el = h("div", { class: "admin-system" });

  async function load() {
    mount(el, h("div", { class: "card card-pad skeleton", style: { height: "240px" } }));
    try {
      draw(await api.admin.system());
    } catch (err) {
      mount(el, errorState({ message: err.message, onRetry: load }));
    }
  }

  function draw(s) {
    const row = (label, value, note) => h("tr", null, h("th", { scope: "row" }, label), h("td", null, value, note ? h("div", { class: "xs muted" }, note) : null));
    const proxyOk = !s.onRender || (s.trustProxy !== false && !isPrivate(s.ip));
    mount(el, h("section", { class: "card card-pad" },
      h("div", { class: "admin-toolbar" },
        h("p", { class: "small muted", style: { marginRight: "auto" } }, "緊急修復部署後，確認這裡的版本與 GitHub 上最新的 commit 相同。"),
        h("button", { class: "btn", type: "button", onClick: load }, icon("refresh-cw"), "重新整理")),
      s.maintenance ? h("div", { class: "alert warn", style: { marginBottom: "12px" } }, icon("construction"), h("span", null, "維護模式開啟中：一般使用者看到的是「維護中」頁面。")) : null,
      h("table", { class: "admin-system-table" }, h("tbody", null,
        row("目前版本", s.commit ? h("a", { href: `${REPO}/commit/${s.commit}`, target: "_blank", rel: "noopener" }, h("code", null, s.commit.slice(0, 7))) : "本機開發（沒有部署版本）"),
        row("已運作", duration(s.uptimeSec), "重新部署或重新啟動後會從 0 開始"),
        row("記憶體", `目前 ${s.memoryMB.rss} MB（JS ${s.memoryMB.heapUsed} MB）・啟動後峰值 ${s.memoryMB.peak ?? "—"} MB`, s.onRender ? "Render 免費方案上限 512 MB，峰值超過 400 MB 會在 log 留下警告" : null),
        row("Node.js", s.node),
        row("維護模式", s.maintenance ? "開啟" : "關閉", "在 Render 的 Environment 設定 MAINTENANCE_MODE"),
        row("代理設定", `TRUST_PROXY = ${JSON.stringify(s.trustProxy)}`,
          proxyOk ? `判斷出的 IP：${s.ip ?? "—"}` : `判斷出的 IP 是 ${s.ip}（代理伺服器），訪客次數會共用。請調整 TRUST_PROXY，見 docs/CICD.md`),
        s.forwardedFor ? row("X-Forwarded-For", h("code", { class: "xs" }, s.forwardedFor)) : null,
      )),
      !proxyOk ? h("div", { class: "alert warn", style: { marginTop: "12px" } }, icon("alert-triangle"), h("span", null, "代理設定可能不正確，所有訪客會被當成同一個人計算 AI 次數。")) : null,
    ));
    refreshIcons(el);
  }

  load();
  return el;
}
