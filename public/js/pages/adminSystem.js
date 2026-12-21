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

const number = (n) => Math.max(0, n).toLocaleString("zh-TW");
const usage = (ai, key) => `${number(ai.used[key])} / ${number(ai.limits[key])}（${ai.limits[key] ? Math.round((ai.used[key] / ai.limits[key]) * 100) : 100}%）`;
const ms = (v) => (v == null ? "—" : `${v} ms`);
const ACTIONS = {
  create: "新增景點", update: "修改景點", delete: "刪除景點", restore: "還原景點", featured: "修改首頁精選", "import-preview": "搜尋匯入景點",
  "update-user": "修改帳號", "delete-user": "刪除帳號", "update-tiers": "修改等級權限",
};

/** @param {{ isOwner: boolean }} opts */
export function SystemPanel({ isOwner }) {
  const el = h("div", { class: "admin-system" });
  const auditEl = h("div");
  const root = h("div", null, el, auditEl);

  async function load() {
    mount(el, h("div", { class: "card card-pad skeleton", style: { height: "240px" } }));
    try {
      draw(await api.admin.system());
    } catch (err) {
      mount(el, errorState({ message: err.message, onRetry: load }));
    }
  }

  function draw(s) {
    const { last5min: m5, total, ai } = s.metrics;
    const row = (label, value, note) => h("tr", null, h("th", { scope: "row" }, label), h("td", null, value, note ? h("div", { class: "xs muted" }, note) : null));
    const proxyOk = !s.onRender || (s.trustProxy !== false && !isPrivate(s.ip));
    mount(el, h("section", { class: "card card-pad" },
      h("div", { class: "admin-toolbar" },
        h("p", { class: "small muted", style: { marginRight: "auto" } }, "緊急修復部署後，確認這裡的版本與 GitHub 上最新的 commit 相同。"),
        h("button", { class: "btn", type: "button", onClick: () => { load(); if (isOwner) loadAudit(); } }, icon("refresh-cw"), "重新整理")),
      s.maintenance ? h("div", { class: "alert warn", style: { marginBottom: "12px" } }, icon("construction"), h("span", null, "維護模式開啟中：一般使用者看到的是「維護中」頁面。")) : null,
      s.warnings.map((w) => h("div", { class: "alert warn", style: { marginBottom: "12px" } }, icon("alert-triangle"), h("span", null, w))),
      h("table", { class: "admin-system-table" }, h("tbody", null,
        row("目前版本", s.commit ? h("a", { href: `${REPO}/commit/${s.commit}`, target: "_blank", rel: "noopener" }, h("code", null, s.commit.slice(0, 7))) : "本機開發（沒有部署版本）"),
        row("已運作", duration(s.uptimeSec), "重新部署或重新啟動後會從 0 開始"),
        row("記憶體", `目前 ${s.memoryMB.rss} MB（JS ${s.memoryMB.heapUsed} MB）・啟動後峰值 ${s.memoryMB.peak ?? "—"} MB`, s.onRender ? "Render 免費方案上限 512 MB，峰值超過 400 MB 會在 log 留下警告" : null),
        row("今日全站 AI 額度", h("div", { style: { display: "grid", gap: "2px" } },
          h("span", null, `請求 ${usage(s.ai, "requests")}`), h("span", null, `輸入 token ${usage(s.ai, "inputTokens")}`), h("span", null, `輸出 token ${usage(s.ai, "outputTokens")}`)),
          "所有使用者合計，處理中的請求會先預留最大用量。用完後 AI 暫停到明天；在 Render 用 AI_DAILY_* 調整"),
        row("最近 5 分鐘", `${m5.requests} 個請求・伺服器錯誤 ${m5.serverErrors}・回應時間 p50 ${ms(m5.p50)}、p95 ${ms(m5.p95)}`),
        row("啟動後累計", `${total.requests} 個請求・4xx ${total.clientErrors}・5xx ${total.serverErrors}`,
          `AI 成功 ${ai.aiOk}、失敗 ${ai.aiFailed}、忙碌 ${ai.aiBusy}、個人次數用完 ${ai.aiQuota}、全站額度用完 ${ai.aiGlobalQuota}、改用關鍵字檢索 ${ai.retrievalFallback}`),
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

  /** 管理操作稽核紀錄（只有系統管理員看得到） */
  async function loadAudit() {
    try {
      const list = await api.admin.audit();
      mount(auditEl, h("section", { class: "card card-pad", style: { marginTop: "16px" } },
        h("h2", { style: { fontSize: "1.1rem", marginBottom: "8px" } }, "管理操作紀錄（最近 50 筆）"),
        list.length
          ? h("div", { class: "admin-table-wrap" }, h("table", { class: "admin-system-table" }, h("tbody", null, list.map((a) => h("tr", null,
              h("th", { scope: "row" }, a.at ? new Date(a.at).toLocaleString("zh-TW") : "—"),
              h("td", null, ACTIONS[a.action] ?? a.action, h("div", { class: "xs muted" }, h("code", null, JSON.stringify(a.detail)), ` 操作者 ${a.by}`)))))))
          : h("p", { class: "small muted" }, "還沒有紀錄。")));
    } catch (err) {
      mount(auditEl, errorState({ message: err.message, onRetry: loadAudit }));
    }
  }

  load();
  if (isOwner) loadAudit();
  return root;
}
