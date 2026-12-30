import { locale, translateUi } from "../core/i18n.js";
import { h, icon, mount, refreshIcons, setupMenu } from "../core/dom.js";
import { api } from "../core/api.js";
import { confirmDialog } from "../core/modal.js";
import { uid } from "../core/store.js";
import { toast } from "../core/toast.js";
import { renderMarkdown } from "../lib/markdown.js";
import { aiRemaining, can, lockedReason, onAccess } from "../core/access.js";
import { FEATURE_LABELS, allow } from "./featureGate.js";

export const QUICK_PROMPTS = [
  { text: translateUi("幫我規劃北海道五天四夜"), mode: "plan", icon: "snowflake" },
  { text: translateUi("推薦適合情侶的旅遊地點"), mode: "ask", icon: "heart" },
  { text: translateUi("預算兩萬元可以去哪裡？"), mode: "ask", icon: "wallet" },
  { text: translateUi("十一月去哪裡賞楓？"), mode: "ask", icon: "flower-2" },
  { text: translateUi("幫我安排台南兩天一夜美食行程"), mode: "plan", icon: "utensils" },
  { text: translateUi("推薦適合親子旅遊的景點"), mode: "ask", icon: "baby" },
];

/** AI 產生行程後的快捷調整 */
export const ADJUSTMENTS = [
  { label: translateUi("降低預算"), instruction: "請降低整體預算：改用較平價的餐廳、住宿與交通方式，其他安排盡量不變。" },
  { label: translateUi("增加美食"), instruction: "請在行程中增加更多在地美食與小吃體驗，其他安排盡量不變。" },
  { label: translateUi("行程輕鬆一點"), instruction: "請讓行程輕鬆一點：每天減少景點數量、延長停留時間、保留休息時段。" },
  { label: translateUi("增加購物時間"), instruction: "請增加購物時間，安排適合購物的商圈或市集，其他安排盡量不變。" },
  { label: translateUi("雨天備案"), instruction: "請把戶外景點換成適合雨天的室內景點，並在 tips 中說明雨天備案。" },
  { label: translateUi("親子友善"), instruction: "請調整成親子友善的行程：適合小孩的景點、步調放慢、交通方便。" },
  { label: translateUi("減少交通時間"), instruction: "請調整順序與地點，減少景點之間的移動時間，同一區域的景點排在同一天。" },
  { label: translateUi("重新安排行程"), instruction: "請在相同目的地、天數與條件下，重新安排一份不同的行程。" },
];

/** 看起來是在要一份行程（例如「北海道五天四夜」「幫我安排台南行程」） */
const NUM = "0-9一二兩三四五六七八九十";
const PLAN_RE = new RegExp(`行程|自由行|(規劃|安排|排).{0,8}(天|日遊|路線)|[${NUM}]+\\s*(天|日)\\s*([${NUM}]+\\s*夜)?(遊|行|之旅|自由行)?`);
export const looksLikePlanRequest = (text) => PLAN_RE.test(text) || /\bitinerar(?:y|ies)\b|\b\d+[- ]day\b|\b(?:plan|schedule|organize)\b.{0,50}\b(?:trip|tour|days?|vacation|holiday)\b/i.test(text);

const timeText = (at) => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

/**
 * AI 旅遊助理聊天面板
 * @param {HTMLElement} container
 * @param {{
 *   getMessages: () => any[],
 *   setMessages: (msgs: any[]) => void,
 *   onPlan: (text: string, instruction?: string) => Promise<{content: string, sources?: any[]}>,
 *   hasPlan: () => boolean,
 *   getTrip?: () => {destination: string, outline: string}|null,
 *   linkify?: (name: string) => string|null,
 *   history?: () => {title: string, href: string, count: number}[],
 * }} opts
 */
export function AIChat(container, opts) {
  let mode = opts.hasPlan() ? "ask" : "plan";
  let busy = false;
  let controller = null;

  const list = h("div", { class: "chat-messages", role: "log", "aria-live": "polite", "aria-label": translateUi("對話內容") });
  const textarea = h("textarea", {
    rows: 1,
    placeholder: "",
    "aria-label": translateUi("輸入訊息"),
    maxlength: 1000,
  });
  const sendBtn = h("button", { class: "btn btn-primary", type: "submit", "aria-label": translateUi("送出") }, icon("send"));
  const modeBtns = {
    plan: h("button", { type: "button", onClick: () => setMode("plan") }, icon("route"), translateUi("規劃 / 修改行程")),
    ask: h("button", { type: "button", onClick: () => setMode("ask") }, icon("message-circle"), translateUi("旅遊問答")),
  };
  const historyMenu = h("div", { class: "menu" });
  const adjustWrap = h("div", { class: "adjust-bar", "aria-label": translateUi("快捷調整行程") });
  const hint = h("span", { class: "xs muted" });

  const form = h(
    "form",
    { class: "chat-input", onSubmit: (e) => { e.preventDefault(); send(textarea.value); } },
    adjustWrap,
    h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, h("div", { class: "mode-switch", role: "group", "aria-label": translateUi("對話模式") }, modeBtns.plan, modeBtns.ask), hint),
    h("div", { class: "row" }, textarea, sendBtn),
  );

  container.classList.add("chat");
  mount(container, list, form);

  // Enter 送出、Shift+Enter 換行；中文輸入法選字中不送出
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      send(textarea.value);
    }
  });
  textarea.addEventListener("input", autosize);

  function autosize() {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 160) + "px";
  }

  function setMode(m) {
    mode = m;
    modeBtns.plan.setAttribute("aria-pressed", String(m === "plan"));
    modeBtns.ask.setAttribute("aria-pressed", String(m === "ask"));
    textarea.placeholder =
      m === "plan"
        ? opts.hasPlan()
          ? translateUi("想怎麼調整行程？例如：第二天加入溫泉")
          : translateUi("描述你的旅程，例如：北海道五天四夜，預算三萬")
        : translateUi("問我任何旅遊問題（Enter 送出，Shift+Enter 換行）");
    const feature = m === "plan" ? "plan" : "chat";
    const left = aiRemaining();
    hint.textContent = !can(feature)
      ? lockedReason(`「${FEATURE_LABELS[feature]}」`)
      : [m === "plan" ? (opts.hasPlan() ? translateUi("會修改右側行程") : translateUi("會產生每日行程與地圖")) : translateUi("根據景點資料庫回答"), left != null ? translateUi("今日 AI 剩 @0@ 次", [left]) : null].filter(Boolean).join("・");
    hint.classList.toggle("warn", !can(feature) || left === 0);
  }

  function renderAdjust() {
    adjustWrap.replaceChildren();
    if (!opts.hasPlan()) return;
    adjustWrap.append(
      ...ADJUSTMENTS.map((a) =>
        h("button", { class: "chip sm", type: "button", disabled: busy, onClick: () => send(a.label, { mode: "plan", instruction: a.instruction }) }, a.label),
      ),
    );
  }

  function renderMessages() {
    const msgs = opts.getMessages();
    list.replaceChildren();
    if (!msgs.length) {
      list.append(
        h(
          "div",
          { class: "msg assistant" },
          h("div", { class: "avatar", "aria-hidden": "true" }, icon("bot")),
          h("div", { class: "msg-col" }, h("div", { class: "bubble" }, translateUi("嗨！我是旅途小幫手。告訴我想去哪、玩幾天、預算多少，我會從景點資料庫找資料，幫你排出每日行程與地圖。"))),
        ),
        h(
          "div",
          { class: "quick-prompts" },
          QUICK_PROMPTS.map((p) => h("button", { type: "button", onClick: () => send(p.text, { mode: p.mode }) }, icon(p.icon), h("span", null, p.text))),
        ),
      );
    }
    msgs.forEach((m, i) => list.append(renderMessage(m, i === msgs.length - 1)));
    refreshIcons(list);
    list.scrollTop = list.scrollHeight;
  }

  function renderMessage(m, isLast) {
    const isUser = m.role === "user";
    const bubble = h("div", { class: `bubble${m.kind === "error" ? " error" : ""}` });
    if (isUser || m.kind === "error") bubble.textContent = m.content;
    else bubble.append(renderMarkdown(m.content, { linkify: opts.linkify }));
    const actions = isUser
      ? null
      : [
          h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("複製回答"), title: translateUi("複製"), onClick: () => copy(m.content) }, icon("copy")),
          isLast && !busy ? h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("重新產生回答"), title: translateUi("重新產生"), onClick: regenerate }, icon("refresh-cw")) : null,
          m.mode !== "plan" && m.kind !== "error" && m.content
            ? h("button", { class: "chip sm plan-from", type: "button", disabled: busy, title: opts.hasPlan() ? translateUi("依這段建議修改右側的每日行程") : translateUi("依這段建議產生每日行程與地圖"), onClick: () => planFrom(m) }, icon("calendar-plus"), opts.hasPlan() ? translateUi("依建議修改行程") : translateUi("排進每日行程"))
            : null,
        ];
    return h(
      "div",
      { class: `msg ${m.role}`, dataset: { id: m.id } },
      h("div", { class: "avatar", "aria-hidden": "true" }, icon(isUser ? "user" : "bot")),
      h(
        "div",
        { class: "msg-col" },
        bubble,
        m.sources?.length
          ? h("div", { class: "chat-sources" }, h("span", { class: "src db" }, translateUi("資料庫")), m.sources.map((s) => h("a", { href: `#/destination/${encodeURIComponent(s.id)}` }, s.name)))
          : null,
        h("div", { class: "msg-meta" }, h("time", { datetime: new Date(m.at).toISOString() }, timeText(m.at)), m.mode === "plan" && !isUser ? h("span", { class: "src ai" }, translateUi("AI 行程")) : null, actions),
      ),
    );
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast(translateUi("已複製回答"));
    } catch {
      toast(translateUi("無法存取剪貼簿"), { type: "error" });
    }
  }

  function setBusy(b) {
    busy = b;
    sendBtn.disabled = b;
    sendBtn.replaceChildren(icon(b ? "loader-2" : "send"));
    refreshIcons(sendBtn);
    renderAdjust();
    refreshIcons(adjustWrap);
  }

  /** 把一則問答的回答交給行程規劃：沒有行程就產生，已有行程就依建議修改 */
  function planFrom(m) {
    const msgs = opts.getMessages();
    const idx = msgs.findIndex((x) => x.id === m.id);
    const question = msgs.slice(0, idx).reverse().find((x) => x.role === "user")?.content ?? "";
    const request = `${question}\n\n請依照以下建議排出每日行程：\n${m.content}`.slice(0, 1000);
    const instruction = opts.hasPlan() ? `依照這段建議調整行程：${m.content}`.slice(0, 500) : undefined;
    send(opts.hasPlan() ? translateUi("依照上面的建議修改行程") : translateUi("把上面的建議排進每日行程"), { mode: "plan", request, instruction });
  }

  /**
   * 送出訊息；instruction 有值時代表「修改行程」，request 為實際送給行程規劃的內容（預設同顯示文字）。
   * 還沒有行程時，在問答模式輸入「北海道五天」這類規劃需求，會自動改用規劃模式。
   */
  async function send(raw, { mode: requested, instruction, request } = {}) {
    const text = String(raw ?? "").trim();
    if (!text || busy) return;
    let m = requested ?? mode;
    if (!allow(m === "plan" || (m === "ask" && !opts.hasPlan() && looksLikePlanRequest(text) && !requested) ? "plan" : "chat")) return;
    if (!requested && m === "ask" && !opts.hasPlan() && looksLikePlanRequest(text)) {
      m = "plan";
      setMode("plan");
      toast(translateUi("看起來是行程需求，已改用「規劃行程」模式"), { type: "info" });
    }
    textarea.value = "";
    autosize();
    const msgs = [...opts.getMessages(), { id: uid("m"), role: "user", content: text, at: Date.now(), mode: m, instruction, ...(request ? { request } : {}) }];
    opts.setMessages(msgs);
    await respond(request ?? text, m, instruction);
  }

  async function respond(text, m, instruction) {
    setBusy(true);
    const pending = { id: uid("m"), role: "assistant", content: "", at: Date.now(), mode: m };
    renderMessages();
    const typing = h("div", { class: "msg assistant" }, h("div", { class: "avatar" }, icon("bot")), h("div", { class: "msg-col" }, h("div", { class: "bubble", "aria-label": translateUi("AI 思考中") }, h("span", { class: "typing-dots" }, h("span"), h("span"), h("span")))));
    list.append(typing);
    refreshIcons(typing);
    list.scrollTop = list.scrollHeight;

    try {
      if (m === "plan") {
        const result = await opts.onPlan(text, instruction);
        pending.content = result.content;
        pending.sources = result.sources;
      } else {
        controller = new AbortController();
        const history = opts
          .getMessages()
          .filter((x) => x.kind !== "error" && x.content)
          .slice(-11, -1)
          .map((x) => ({ role: x.role, content: x.content.slice(0, 2000) }));
        const trip = opts.getTrip?.();
        let bubble = null;
        const result = await api.chat(
          { message: text, history, ...(trip ? { trip } : {}) },
          {
            signal: controller.signal,
            onDelta: (full) => {
              if (!bubble) {
                typing.remove();
                const el = renderMessage({ ...pending, content: full }, false);
                list.append(el);
                refreshIcons(el);
                bubble = el.querySelector(".bubble");
              }
              bubble.replaceChildren(renderMarkdown(full, { linkify: opts.linkify }));
              list.scrollTop = list.scrollHeight;
            },
          },
        );
        pending.content = result.text || translateUi("（沒有收到回答，請再試一次）");
        pending.sources = result.sources;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      pending.kind = "error";
      pending.content = err?.message || translateUi("發生錯誤，請稍後再試。");
    } finally {
      controller = null;
      typing.remove();
      if (pending.content) opts.setMessages([...opts.getMessages(), pending]);
      setBusy(false);
      setMode(mode);
      renderMessages();
    }
  }

  function regenerate() {
    const msgs = opts.getMessages();
    const lastUserIdx = msgs.map((x) => x.role).lastIndexOf("user");
    if (lastUserIdx < 0) return;
    const u = msgs[lastUserIdx];
    opts.setMessages(msgs.slice(0, lastUserIdx + 1));
    respond(u.request ?? u.content, u.mode ?? "ask", u.instruction);
  }

  async function clear() {
    if (!opts.getMessages().length) return;
    const ok = await confirmDialog({ title: translateUi("清除對話"), message: translateUi("確定要清除這個行程的所有對話紀錄嗎？行程內容不會受影響。"), confirmText: translateUi("清除"), danger: true });
    if (!ok) return;
    controller?.abort();
    opts.setMessages([]);
    renderMessages();
    toast(translateUi("已清除對話"));
  }

  /** 聊天面板標題列上的按鈕（由外部放到 col-head） */
  function headerTools() {
    const items = () => {
      const hist = opts.history?.() ?? [];
      return hist.length
        ? hist.map((x) => h("a", { class: "menu-item", href: x.href }, icon("message-circle"), h("span", null, x.title), h("span", { class: "xs muted", style: { marginLeft: "auto" } }, translateUi("@0@ 則", [x.count]))))
        : [h("div", { class: "menu-item muted" }, translateUi("還沒有其他對話紀錄"))];
    };
    const listEl = h("div", { class: "menu-list", role: "menu" });
    const toggle = h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("歷史對話紀錄"), title: translateUi("歷史對話"), "aria-haspopup": "true", "aria-expanded": "false", dataset: { menuToggle: "" }, onClick: () => { listEl.replaceChildren(...items()); refreshIcons(listEl); } }, icon("history"));
    historyMenu.replaceChildren(toggle, listEl);
    setupMenu(historyMenu);
    return [historyMenu, h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("清除對話"), title: translateUi("清除對話"), onClick: clear }, icon("trash-2"))];
  }

  setMode(mode);
  renderMessages();
  renderAdjust();
  // 會員等級或剩餘次數改變時更新提示（頁面離開後自動取消訂閱）
  const offAccess = onAccess(() => {
    if (!container.isConnected) return offAccess();
    setMode(mode);
  });

  return {
    send,
    headerTools,
    refresh() {
      setMode(mode);
      renderMessages();
      renderAdjust();
      refreshIcons(adjustWrap);
    },
    setMode,
    focus: () => textarea.focus(),
    abort: () => controller?.abort(),
  };
}
