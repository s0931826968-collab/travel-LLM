import { translateUi } from "../core/i18n.js";
import { h, icon, mount, refreshIcons, setupMenu } from "../core/dom.js";
import { authEnabled, onAuthChange, signIn, signOut } from "../core/auth.js";
import { accountInfo, onAccount, onSyncStatus } from "../core/cloudSync.js";
import { toast } from "../core/toast.js";
import { access, onAccess } from "../core/access.js";

const STATUS_TEXT = {
  syncing: ["refresh-cw", translateUi("同步中…")],
  synced: ["cloud-check", translateUi("已同步到雲端")],
  error: ["cloud-off", translateUi("同步失敗，稍後重試")],
  "signed-out": ["cloud-off", translateUi("未登入")],
};

/** 顯示名稱：暱稱 > Google 名稱 > Email */
export const displayName = (user, acc = accountInfo()) => acc?.nickname || user?.name || user?.email || translateUi("會員");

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
  onAccount(() => user && draw());
  onAccess(() => user && draw());

  function draw() {
    if (user === undefined || !authEnabled()) return mount(slot);
    if (!user) {
      mount(slot, h("button", { class: "btn btn-sm btn-primary account-login", type: "button", onClick: login }, icon("log-in"), h("span", { class: "hide-sm" }, translateUi("登入"))));
      refreshIcons(slot);
      return;
    }
    const avatar = user.photo
      ? h("img", { class: "avatar-img", src: user.photo, alt: "", referrerpolicy: "no-referrer" })
      : h("span", { class: "avatar-initial" }, displayName(user).slice(0, 1).toUpperCase());
    const menu = h("div", { class: "menu account-menu" },
      h("button", { class: "icon-btn account-btn", type: "button", "data-menu-toggle": "", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": translateUi("帳號：@0@", [displayName(user)]) }, avatar),
      h("div", { class: "menu-list", role: "menu" },
        h("div", { class: "account-head" }, h("b", null, displayName(user), access()?.tier === "vip" ? h("span", { class: "tier-badge vip" }, icon("crown"), "VIP") : null), h("span", { class: "xs muted" }, user.email || "")),
        statusEl,
        h("a", { class: "menu-item", href: "#/account", role: "menuitem" }, icon("user-round"), translateUi("會員中心")),
        accountInfo()?.isAdmin ? h("a", { class: "menu-item", href: "#/admin", role: "menuitem" }, icon("settings"), translateUi("管理後台")) : null,
        h("a", { class: "menu-item", href: "#/trips", role: "menuitem" }, icon("calendar-days"), translateUi("我的行程")),
        h("a", { class: "menu-item", href: "#/favorites", role: "menuitem" }, icon("heart"), translateUi("我的收藏")),
        h("button", { class: "menu-item", type: "button", role: "menuitem", onClick: () => signOut().then(() => toast(translateUi("已登出，這台裝置上的個人資料已清除"))) }, icon("log-out"), translateUi("登出")),
      ),
    );
    mount(slot, menu);
    setupMenu(menu);
    drawStatus();
    refreshIcons(slot);
  }
}

/** 收藏、行程頁上方的提示：未登入時建議登入以同步 */
export function SyncBanner(text) {
  const el = h("div");
  const off = onAuthChange((u) => {
    if (!el.isConnected && el.dataset.mounted) return off();
    el.dataset.mounted = "1";
    if (!authEnabled() || u !== null) return mount(el);
    mount(el, h("div", { class: "alert info sync-banner" }, icon("cloud"), h("span", null, text), h("button", { class: "btn btn-sm btn-primary", type: "button", onClick: login }, icon("log-in"), translateUi("用 Google 登入"))));
    refreshIcons(el);
  });
  return el;
}
