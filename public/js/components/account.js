import { h, icon, mount, refreshIcons, setupMenu } from "../core/dom.js";
import { authEnabled, onAuthChange, signIn, signOut } from "../core/auth.js";
import { deleteCloudData, onSyncStatus } from "../core/cloudSync.js";
import { confirmDialog } from "../core/modal.js";
import { toast } from "../core/toast.js";

const STATUS_TEXT = {
  syncing: ["refresh-cw", "同步中…"],
  synced: ["cloud-check", "已同步到雲端"],
  error: ["cloud-off", "同步失敗，稍後重試"],
  "signed-out": ["cloud-off", "未登入"],
};

export async function login() {
  try {
    await signIn();
  } catch (err) {
    toast(err.message, { type: "error" });
  }
}

/** 導覽列右上角的登入按鈕／帳號選單 */
export function initAccount() {
  const slot = document.getElementById("account-slot");
  if (!slot) return;
  let status = "signed-out";
  let user;
  const statusEl = h("div", { class: "menu-item muted account-status", role: "status" });
  const drawStatus = () => {
    const [ic, text] = STATUS_TEXT[status] ?? STATUS_TEXT["signed-out"];
    mount(statusEl, icon(ic), text);
    refreshIcons(statusEl);
  };
  onSyncStatus((s) => {
    status = s;
    drawStatus();
  });

  onAuthChange((u) => {
    user = u;
    draw();
  });

  function draw() {
    if (user === undefined || !authEnabled()) return mount(slot);
    if (!user) {
      mount(slot, h("button", { class: "btn btn-sm btn-primary account-login", type: "button", onClick: login }, icon("log-in"), h("span", { class: "hide-sm" }, "登入")));
      refreshIcons(slot);
      return;
    }
    const avatar = user.photo
      ? h("img", { class: "avatar-img", src: user.photo, alt: "", referrerpolicy: "no-referrer" })
      : h("span", { class: "avatar-initial" }, (user.name || user.email || "?").slice(0, 1).toUpperCase());
    const menu = h("div", { class: "menu account-menu" },
      h("button", { class: "icon-btn account-btn", type: "button", "data-menu-toggle": "", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": `帳號：${user.name || user.email}` }, avatar),
      h("div", { class: "menu-list", role: "menu" },
        h("div", { class: "account-head" }, h("b", null, user.name || "已登入"), h("span", { class: "xs muted" }, user.email || "")),
        statusEl,
        h("a", { class: "menu-item", href: "#/trips", role: "menuitem" }, icon("calendar-days"), "我的行程"),
        h("a", { class: "menu-item", href: "#/favorites", role: "menuitem" }, icon("heart"), "我的收藏"),
        h("button", { class: "menu-item", type: "button", role: "menuitem", onClick: () => signOut().then(() => toast("已登出，這台裝置上的個人資料已清除")) }, icon("log-out"), "登出"),
        h("button", { class: "menu-item danger", type: "button", role: "menuitem", onClick: removeData }, icon("trash-2"), "刪除我的雲端資料"),
      ),
    );
    mount(slot, menu);
    setupMenu(menu);
    drawStatus();
    refreshIcons(slot);
  }

  async function removeData() {
    const ok = await confirmDialog({ title: "刪除雲端資料", message: "會永久刪除你在雲端的收藏、收藏清單、行程、預算與行李清單，無法復原。確定要刪除嗎？", confirmText: "永久刪除", danger: true });
    if (!ok) return;
    try {
      await deleteCloudData();
      await signOut();
      toast("已刪除你的雲端資料並登出");
    } catch (err) {
      toast(`刪除失敗：${err.message}`, { type: "error" });
    }
  }
}

/** 收藏、行程頁上方的提示：未登入時建議登入以同步 */
export function SyncBanner(text) {
  const el = h("div");
  const off = onAuthChange((u) => {
    if (!el.isConnected && el.dataset.mounted) return off();
    el.dataset.mounted = "1";
    if (!authEnabled() || u !== null) return mount(el);
    mount(el, h("div", { class: "alert info sync-banner" }, icon("cloud"), h("span", null, text), h("button", { class: "btn btn-sm btn-primary", type: "button", onClick: login }, icon("log-in"), "用 Google 登入")));
    refreshIcons(el);
  });
  return el;
}
