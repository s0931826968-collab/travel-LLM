/**
 * 管理後台：帳號管理、等級權限兩個分頁。
 * 所有操作都由後端再檢查一次（不能動自己、不能動 ADMIN_EMAILS 的管理員等）。
 */
import { debounce, h, icon, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { confirmDialog, promptDialog } from "../core/modal.js";
import { toast } from "../core/toast.js";
import { emptyState, errorState } from "../components/states.js";

const TIER_LABEL = { guest: "訪客", normal: "一般會員", vip: "VIP 會員" };
const FEATURES = [
  { id: "plan", label: "AI 行程規劃", note: "後端限制" },
  { id: "chat", label: "AI 旅遊問答", note: "後端限制" },
  { id: "pdf", label: "匯出 PDF／列印", note: "網頁上停用按鈕與列印" },
  { id: "share", label: "分享行程連結", note: "網頁上停用按鈕" },
];
const dateTime = (ms) => (ms ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms)) : "—");

/* ================= 帳號管理 ================= */

/** @param {{ me: { uid: string }, isOwner: boolean }} opts：isOwner＝系統管理員（ADMIN_EMAILS），才能指派管理員與刪除帳號 */
export function UsersPanel({ me, isOwner }) {
  const el = h("div", { class: "admin-users" });
  let list = null;
  let error = null;
  let q = "";
  let filter = "";
  let busy = new Set();

  const search = h("input", { class: "input", type: "search", placeholder: "搜尋名稱或 Email…", "aria-label": "搜尋帳號" });
  search.addEventListener("input", debounce(() => { q = search.value.trim().toLowerCase(); drawRows(); }, 200));
  const filterSel = h("select", { class: "select", "aria-label": "篩選", onChange: (e) => { filter = e.target.value; drawRows(); } },
    [["", "全部帳號"], ["vip", "VIP 會員"], ["normal", "一般會員"], ["admin", "管理員"], ["disabled", "已停用"]].map(([v, t]) => h("option", { value: v }, t)));
  const countEl = h("span", { class: "small muted" });
  const rows = h("tbody");
  const toolbar = h("div", { class: "admin-toolbar" }, search, filterSel, countEl, h("button", { class: "btn", type: "button", onClick: load }, icon("refresh-cw"), "重新整理"));
  const table = h("div", { class: "admin-table-wrap" }, h("table", { class: "admin-table admin-users-table" },
    h("thead", null, h("tr", null, ["帳號", "等級", "使用狀況", "加入／最後登入", "操作"].map((t) => h("th", { scope: "col" }, t)))), rows));

  async function load() {
    error = null;
    if (!list) mount(el, h("div", { class: "card card-pad skeleton", style: { height: "320px" } }));
    try {
      list = await api.admin.users();
    } catch (err) {
      error = err;
    }
    draw();
  }

  function draw() {
    if (error) return mount(el, errorState({ message: error.message, onRetry: load }));
    mount(el, h("section", { class: "card card-pad" },
      h("p", { class: "small muted", style: { marginBottom: "12px" } }, "登入過的 Google 帳號都會列在這裡。訪客（沒登入的人）不是帳號，權限在「等級權限」設定。"),
      toolbar, table));
    drawRows();
  }

  function drawRows() {
    if (!list) return;
    const shown = list.filter((u) => {
      if (q && !`${u.name ?? ""} ${u.email ?? ""}`.toLowerCase().includes(q)) return false;
      if (filter === "vip" || filter === "normal") return u.tier === filter;
      if (filter === "admin") return u.isAdmin;
      if (filter === "disabled") return u.disabled;
      return true;
    });
    countEl.textContent = `共 ${shown.length} 個帳號`;
    mount(rows, shown.length ? shown.map(row) : h("tr", null, h("td", { colspan: 5 }, emptyState({ iconName: "users", title: "沒有符合的帳號" }))));
  }

  function row(u) {
    const self = u.uid === me.uid;
    const locked = busy.has(u.uid) || (!isOwner && u.isAdmin && !self);
    const avatar = u.picture
      ? h("img", { class: "admin-user-avatar", src: u.picture, alt: "", referrerpolicy: "no-referrer" })
      : h("span", { class: "admin-user-avatar initial" }, (u.name || u.email || "?").slice(0, 1).toUpperCase());
    const tierSel = h("select", { class: "select select-sm", "aria-label": `${u.email} 的等級`, disabled: locked, onChange: (e) => update(u, { tier: e.target.value }, `已把 ${u.email} 設為${TIER_LABEL[e.target.value]}`) },
      h("option", { value: "normal", selected: u.tier === "normal" }, "一般會員"),
      h("option", { value: "vip", selected: u.tier === "vip" }, "VIP 會員"));
    const adminBtn = u.adminSource === "env"
      ? h("span", { class: "xs muted", title: "設定在伺服器的 ADMIN_EMAILS，只能從 .env 修改" }, icon("lock"), " 系統管理員")
      : u.isAdmin && isOwner
        ? h("button", { class: "btn btn-sm", type: "button", disabled: locked || self, title: self ? "不能取消自己的管理員身分" : "", onClick: () => toggleAdmin(u, false) }, icon("shield-minus"), "取消管理員")
        : !isOwner ? null : h("button", { class: "btn btn-sm", type: "button", disabled: locked || u.disabled || !u.emailVerified, title: !u.emailVerified ? "Email 未經 Google 驗證" : "", onClick: () => toggleAdmin(u, true) }, icon("shield-plus"), "設為管理員");
    const protectedAcc = self || u.isAdmin;
    const why = self ? "不能對自己的帳號執行" : u.isAdmin ? "請先取消管理員身分" : "";
    return h("tr", { class: u.disabled ? "is-disabled" : "" },
      h("td", null, h("div", { class: "admin-user" }, avatar, h("div", { style: { minWidth: 0 } },
        h("div", { class: "admin-name" }, u.name || "（未設定名稱）", self ? h("span", { class: "xs muted" }, "（你）") : null),
        h("div", { class: "xs muted admin-user-email" }, u.email ?? u.uid),
        h("div", { class: "admin-flags" },
          u.isAdmin ? h("span", { class: "tag" }, "管理員") : null,
          u.disabled ? h("span", { class: "tag warn" }, "已停用") : null)))),
      h("td", null, tierSel),
      h("td", { class: "small" }, `行程 ${u.trips}・收藏 ${u.favorites}`, h("div", { class: "xs muted" }, `今日 AI ${u.aiToday} 次`)),
      h("td", { class: "xs muted" }, h("div", null, `加入：${dateTime(u.createdAt)}`), h("div", null, `登入：${dateTime(u.lastLoginAt)}`)),
      h("td", null, h("div", { class: "admin-actions" },
        adminBtn,
        u.disabled
          ? h("button", { class: "btn btn-sm", type: "button", disabled: locked, onClick: () => update(u, { disabled: false }, `已啟用 ${u.email}`) }, icon("circle-check"), "啟用")
          : h("button", { class: "btn btn-sm", type: "button", disabled: locked || protectedAcc, title: why, onClick: () => disable(u) }, icon("ban"), "停用"),
        !isOwner ? null : h("button", { class: "btn btn-sm btn-ghost danger-text", type: "button", disabled: locked || protectedAcc, title: why, onClick: () => remove(u) }, icon("trash-2"), "刪除"),
      )),
    );
  }

  async function update(u, body, okText) {
    busy.add(u.uid);
    drawRows();
    try {
      await api.admin.updateUser(u.uid, body);
      Object.assign(u, body, body.isAdmin !== undefined ? { adminSource: body.isAdmin ? "console" : null } : {});
      toast(okText);
    } catch (err) {
      toast(`修改失敗：${err.message}`, { type: "error" });
    } finally {
      busy.delete(u.uid);
      drawRows();
      refreshIcons(rows);
    }
  }

  async function toggleAdmin(u, on) {
    const ok = await confirmDialog({
      title: on ? "設為管理員" : "取消管理員",
      message: on ? `確定要讓 ${u.email} 成為管理員嗎？管理員可以修改景點、首頁精選、會員等級與停用一般帳號（不能指派管理員、刪除帳號或調整等級權限）。` : `確定要取消 ${u.email} 的管理員身分嗎？`,
      confirmText: on ? "設為管理員" : "取消管理員",
      danger: !on,
    });
    if (ok) update(u, { isAdmin: on }, on ? `${u.email} 已成為管理員` : `已取消 ${u.email} 的管理員身分`);
  }

  async function disable(u) {
    const ok = await confirmDialog({ title: "停用帳號", message: `停用後 ${u.email} 會立即被登出、無法使用會員功能（資料保留，可隨時啟用）。確定要停用嗎？`, confirmText: "停用", danger: true });
    if (ok) update(u, { disabled: true }, `已停用 ${u.email}`);
  }

  async function remove(u) {
    const typed = await promptDialog({ title: "刪除帳號（無法復原）", label: `會刪除 ${u.email} 的登入帳號與雲端資料（行程 ${u.trips} 個、收藏 ${u.favorites} 個）。請輸入這個 Email 以確認：`, placeholder: u.email ?? "", confirmText: "永久刪除" });
    if (typed == null) return;
    if (typed.toLowerCase() !== (u.email ?? "").toLowerCase()) return toast("輸入的 Email 不符，沒有刪除", { type: "error" });
    busy.add(u.uid);
    drawRows();
    try {
      await api.admin.deleteUser(u.uid, typed);
      list = list.filter((x) => x.uid !== u.uid);
      toast(`已刪除 ${u.email}`);
    } catch (err) {
      toast(`刪除失敗：${err.message}`, { type: "error" });
    } finally {
      busy.delete(u.uid);
      drawRows();
      refreshIcons(rows);
    }
  }

  load();
  return el;
}

/* ================= 等級權限 ================= */

export function TiersPanel() {
  const el = h("div");
  let saved = null;
  let draft = null;
  let error = null;

  async function load() {
    mount(el, h("div", { class: "card card-pad skeleton", style: { height: "320px" } }));
    try {
      saved = await api.admin.tiers();
      draft = structuredClone(saved);
      error = null;
    } catch (err) {
      error = err;
    }
    draw();
  }

  function draw() {
    if (error) return mount(el, errorState({ message: error.message, onRetry: load }));
    const tiers = ["guest", "normal", "vip"];
    const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
    const quotaCell = (t) => {
      const unlimited = draft[t].aiPerDay == null;
      const num = h("input", { class: "input input-sm", type: "number", min: 0, max: 100000, step: 1, value: unlimited ? "" : draft[t].aiPerDay, disabled: unlimited, "aria-label": `${TIER_LABEL[t]}每日 AI 次數`, inputmode: "numeric" });
      num.addEventListener("change", () => { draft[t].aiPerDay = Math.max(0, Math.round(Number(num.value) || 0)); draw(); });
      const unl = h("label", { class: "checkbox xs" }, h("input", { type: "checkbox", checked: unlimited, onChange: (e) => { draft[t].aiPerDay = e.target.checked ? null : (saved[t].aiPerDay ?? 30); draw(); } }), "不限");
      return h("td", null, h("div", { class: "tier-quota" }, num, h("span", { class: "xs muted" }, "次／天"), unl));
    };
    mount(el, h("section", { class: "card card-pad", style: { display: "grid", gap: "16px" } },
      h("p", { class: "small muted" }, "設定各等級每天可以用幾次 AI（行程規劃＋旅遊問答合計，以台灣時間每天 0 點重新計算），以及可以使用哪些功能。管理員不受限制。"),
      h("div", { class: "admin-table-wrap" }, h("table", { class: "admin-table tier-table" },
        h("thead", null, h("tr", null, h("th", { scope: "col" }, "項目"), tiers.map((t) => h("th", { scope: "col" }, TIER_LABEL[t], t === "guest" ? h("div", { class: "xs muted", style: { fontWeight: 400 } }, "沒登入的人") : null)))),
        h("tbody", null,
          h("tr", null, h("th", { scope: "row" }, "每日 AI 次數"), tiers.map(quotaCell)),
          FEATURES.map((f) => h("tr", null,
            h("th", { scope: "row" }, f.label, h("div", { class: "xs muted", style: { fontWeight: 400 } }, f.note)),
            tiers.map((t) => h("td", null, h("label", { class: "checkbox" }, h("input", { type: "checkbox", checked: draft[t].features[f.id], "aria-label": `${TIER_LABEL[t]}：${f.label}`, onChange: (e) => { draft[t].features[f.id] = e.target.checked; draw(); } }), draft[t].features[f.id] ? "開放" : "關閉"))))),
        ))),
      h("p", { class: "xs muted" }, "「匯出 PDF」與「分享行程」是在網頁上停用按鈕與列印，無法阻止使用者自行截圖。"),
      h("div", { class: "admin-save-bar" },
        dirty ? h("span", { class: "small", style: { color: "var(--color-warning)" } }, "有尚未儲存的變更") : h("span", { class: "small muted" }, "已儲存"),
        h("button", { class: "btn", type: "button", disabled: !dirty, onClick: () => { draft = structuredClone(saved); draw(); } }, "復原"),
        h("button", { class: "btn btn-primary", type: "button", disabled: !dirty, onClick: save }, icon("save"), "儲存設定"),
      ),
    ));
    refreshIcons(el);
  }

  async function save() {
    try {
      await api.admin.saveTiers(draft);
      saved = structuredClone(draft);
      toast("等級權限已更新，約 30 秒內全站生效");
      draw();
    } catch (err) {
      toast(`儲存失敗：${err.message}`, { type: "error" });
    }
  }

  load();
  return el;
}
