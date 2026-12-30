import { translateUi } from "../core/i18n.js";
/**
 * 會員中心：用 Gmail（Google 帳號）註冊／登入，第一次登入自動建立會員。
 * 顯示個人資料、暱稱、統計、旅遊偏好、同步狀態，並提供匯出資料、登出、刪除帳號。
 */
import { h, icon, mount, refreshIcons } from "../core/dom.js";
import { authEnabled, onAuthChange, signOut } from "../core/auth.js";
import { accountInfo, deleteAccount, deleteCloudData, onAccount, onSyncStatus, syncNow, updateNickname } from "../core/cloudSync.js";
import { confirmDialog, promptDialog } from "../core/modal.js";
import { USER_KEYS, store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { displayName, login } from "../components/account.js";
import { QUIZ } from "../lib/recommend.js";
import { access, aiRemaining, onAccess } from "../core/access.js";

const SYNC_TEXT = {
  syncing: ["refresh-cw", translateUi("同步中…")],
  synced: ["cloud-check", translateUi("已同步到雲端")],
  error: ["cloud-off", translateUi("同步失敗，稍後會自動重試")],
  "signed-out": ["cloud-off", translateUi("未登入")],
};

const dateTime = (ms) =>
  ms ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "long", timeStyle: "short" }).format(new Date(ms)) : "—";
const dateOnly = (ms) => (ms ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "long" }).format(new Date(ms)) : "—");

export async function render(page) {
  const body = h("div", { class: "account-page" });
  mount(page, h("div", { class: "container" }, h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, translateUi("會員中心")), h("p", null, translateUi("用 Gmail 登入就能註冊，行程、收藏與偏好會存到雲端，換裝置也不會不見。"))), body));

  let user;
  let status = "signed-out";
  const syncEl = h("div", { class: "account-sync", role: "status" });
  const offs = [
    onAuthChange((u) => { user = u; draw(); }),
    onAccount(() => draw()),
    onSyncStatus((s) => { status = s; drawSync(); }),
    store.subscribe(() => draw()),
    onAccess(() => draw()),
  ];
  return () => offs.forEach((off) => off());

  function draw() {
    if (user === undefined) return mount(body, h("div", { class: "card card-pad skeleton", style: { height: "220px" } }));
    if (!authEnabled()) return mount(body, notConfigured());
    if (!user) return mount(body, guest());
    mount(body, profileCard(), stats(), prefsCard(), dataCard(), dangerCard());
    drawSync();
    refreshIcons(body);
  }

  function drawSync() {
    const [ic, text] = SYNC_TEXT[status] ?? SYNC_TEXT["signed-out"];
    mount(syncEl, icon(ic), h("span", null, text));
    refreshIcons(syncEl);
  }

  /* ---------- 未登入 ---------- */
  function guest() {
    const el = h("section", { class: "card card-pad account-guest" },
      h("div", { class: "account-guest-icon" }, icon("user-round-plus")),
      h("h2", null, translateUi("用 Gmail 註冊／登入")),
      h("p", { class: "muted" }, translateUi("不用另外設定密碼。第一次用 Google 帳號登入，就會自動建立會員。")),
      h("ul", { class: "account-perks" },
        perk("cloud", translateUi("行程、預算、行李清單自動存到雲端")),
        perk("heart", translateUi("收藏與收藏清單在不同裝置同步")),
        perk("smartphone", translateUi("手機、電腦登入同一個帳號就能接著規劃")),
        perk("hard-drive-download", translateUi("這台裝置上原本的資料，登入時會一起存進帳號")),
      ),
      h("button", { class: "btn btn-primary btn-lg", type: "button", onClick: login }, icon("log-in"), translateUi("用 Google 帳號登入")),
      h("p", { class: "xs muted" }, translateUi("我們只會取得你的名稱、Email 與大頭貼，用來顯示在會員中心。")),
    );
    refreshIcons(el);
    return el;
  }

  function notConfigured() {
    return h("div", { class: "alert warn" }, icon("info"), h("span", null, translateUi("網站尚未設定 Google 登入（缺少 Firebase 網頁設定），目前以訪客模式運作，資料只存在這台裝置。")));
  }

  /* ---------- 已登入 ---------- */
  function profileCard() {
    const acc = accountInfo();
    const avatar = user.photo
      ? h("img", { class: "account-avatar", src: user.photo, alt: "", referrerpolicy: "no-referrer" })
      : h("span", { class: "account-avatar initial" }, displayName(user, acc).slice(0, 1).toUpperCase());
    return h("section", { class: "card card-pad account-profile", "aria-label": translateUi("個人資料") },
      avatar,
      h("div", { class: "account-profile-main" },
        h("h2", null, displayName(user, acc), " ", tierBadge()),
        acc?.nickname && user.name ? h("p", { class: "small muted" }, translateUi("Google 名稱：@0@", [user.name])) : null,
        h("p", { class: "small" }, icon("mail"), " ", user.email ?? "—", " ", h("span", { class: "tag neutral" }, translateUi("Google 帳號"))),
        h("dl", { class: "account-meta" },
          h("div", null, h("dt", null, translateUi("加入日期")), h("dd", null, dateOnly(acc?.createdAt))),
          h("div", null, h("dt", null, translateUi("上次登入")), h("dd", null, acc?.lastLoginAt ? dateTime(acc.lastLoginAt) : translateUi("這是第一次登入"))),
          access() ? h("div", null, h("dt", null, translateUi("今日 AI 使用")), h("dd", null, access().policy.aiPerDay == null ? translateUi("@0@ 次（不限次數）", [access().used]) : translateUi("@0@ / @1@ 次，剩 @2@ 次", [access().used, access().policy.aiPerDay, aiRemaining()]))) : null,
        ),
      ),
      h("div", { class: "account-profile-actions" },
        h("button", { class: "btn btn-sm", type: "button", onClick: editNickname }, icon("pencil"), acc?.nickname ? translateUi("修改暱稱") : translateUi("設定暱稱")),
        acc?.nickname ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => saveNickname(null) }, translateUi("改回 Google 名稱")) : null,
      ),
    );
  }

  function tierBadge() {
    const a = access();
    if (!a || a.tier === "guest") return null;
    return h("span", { class: `tier-badge ${a.tier}` }, a.tier === "vip" ? icon("crown") : null, translateUi(a.tierLabel));
  }

  async function editNickname() {
    const value = await promptDialog({ title: translateUi("設定暱稱"), label: translateUi("暱稱（最多 30 字）"), value: accountInfo()?.nickname ?? user.name ?? "", confirmText: translateUi("儲存") });
    if (value == null) return;
    if (value.length > 30) return toast(translateUi("暱稱最多 30 個字"), { type: "error" });
    saveNickname(value);
  }

  async function saveNickname(value) {
    try {
      await updateNickname(value);
      toast(value ? translateUi("暱稱已更新") : translateUi("已改回 Google 名稱"));
    } catch (err) {
      toast(translateUi("更新失敗：@0@", [err.message]), { type: "error" });
    }
  }

  function stats() {
    const s = store.get();
    const item = (href, ic, k, v) => h("a", { class: "stat account-stat", href }, h("span", { class: "k" }, icon(ic), k), h("span", { class: "v" }, String(v)));
    return h("section", { class: "account-stats", "aria-label": translateUi("我的資料統計") },
      item("#/trips", "calendar-days", translateUi("行程"), s.trips.length),
      item("#/favorites", "heart", translateUi("收藏"), s.favorites.length),
      item("#/favorites", "folder", translateUi("收藏清單"), s.lists.length),
      item("#/compare", "columns-3", translateUi("比較中"), s.compare.length),
    );
  }

  function prefsCard() {
    const p = store.get().prefs;
    const label = (list, id) => translateUi(list.find((x) => x.id === id)?.label);
    const chips = p
      ? [
          ...(p.styles ?? []).map((id) => label(QUIZ.styles, id)),
          label(QUIZ.budgets, p.budget) && translateUi("預算 @0@", [label(QUIZ.budgets, p.budget)]),
          label(QUIZ.days, p.days),
          label(QUIZ.companions, p.companion),
          p.month && translateUi("@0@ 月出發", [p.month]),
        ].filter(Boolean)
      : [];
    return h("section", { class: "card card-pad" },
      h("div", { class: "account-section-head" },
        h("h2", null, icon("wand-sparkles"), translateUi("旅遊偏好")),
        h("a", { class: "btn btn-sm", href: "#/quiz" }, chips.length ? translateUi("重新測驗") : translateUi("做偏好測驗")),
      ),
      chips.length
        ? h("div", { class: "chip-row" }, chips.map((c) => h("span", { class: "tag" }, c)))
        : h("p", { class: "muted small" }, translateUi("尚未設定。做完偏好測驗後，首頁與探索頁會依你的偏好推薦目的地。")),
    );
  }

  function dataCard() {
    return h("section", { class: "card card-pad" },
      h("div", { class: "account-section-head" }, h("h2", null, icon("cloud"), translateUi("雲端同步與資料"))),
      syncEl,
      h("p", { class: "small muted" }, translateUi("每次修改都會在幾秒內自動存到雲端。")),
      h("div", { class: "account-actions" },
        h("button", { class: "btn btn-sm", type: "button", onClick: () => syncNow().then(() => status === "synced" && toast(translateUi("已同步到雲端"))) }, icon("refresh-cw"), translateUi("立即同步")),
        h("button", { class: "btn btn-sm", type: "button", onClick: exportData }, icon("download"), translateUi("匯出我的資料（JSON）")),
        h("button", { class: "btn btn-sm", type: "button", onClick: () => signOut().then(() => toast(translateUi("已登出，這台裝置上的個人資料已清除"))) }, icon("log-out"), translateUi("登出")),
      ),
    );
  }

  function exportData() {
    const s = store.get();
    const data = {
      exportedAt: new Date().toISOString(),
      account: { name: user.name, email: user.email, nickname: accountInfo()?.nickname ?? null },
      ...Object.fromEntries(USER_KEYS.map((k) => [k, s[k]])),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = h("a", { href: url, download: translateUi("旅途小幫手-我的資料-@0@.json", [new Date().toISOString().slice(0, 10)]) });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(translateUi("已下載你的資料"));
  }

  function dangerCard() {
    return h("section", { class: "card card-pad account-danger" },
      h("div", { class: "account-section-head" }, h("h2", null, icon("shield-alert"), translateUi("帳號管理"))),
      h("div", { class: "account-danger-row" },
        h("div", null, h("b", null, translateUi("清除雲端資料")), h("p", { class: "small muted" }, translateUi("刪除雲端的收藏、清單、行程與偏好，已分享的連結也會失效；保留會員帳號。"))),
        h("button", { class: "btn btn-sm btn-danger", type: "button", onClick: clearData }, icon("trash-2"), translateUi("清除資料")),
      ),
      h("div", { class: "account-danger-row" },
        h("div", null, h("b", null, translateUi("刪除帳號")), h("p", { class: "small muted" }, translateUi("永久刪除會員帳號與所有雲端資料。之後用同一個 Gmail 登入會建立全新的帳號。"))),
        h("button", { class: "btn btn-sm btn-danger", type: "button", onClick: removeAccount }, icon("user-x"), translateUi("刪除帳號")),
      ),
    );
  }

  async function clearData() {
    const ok = await confirmDialog({ title: translateUi("清除雲端資料"), message: translateUi("會永久刪除你在雲端的收藏、收藏清單、行程、預算與行李清單，已分享的行程連結也會失效，無法復原。建議先匯出備份。確定要清除嗎？"), confirmText: translateUi("永久清除"), danger: true });
    if (!ok) return;
    try {
      await deleteCloudData();
      await signOut();
      toast(translateUi("已清除你的雲端資料並登出"));
    } catch (err) {
      toast(translateUi("清除失敗：@0@", [err.message]), { type: "error" });
    }
  }

  async function removeAccount() {
    const ok = await confirmDialog({ title: translateUi("刪除帳號"), message: translateUi("會永久刪除 @0@ 的會員資料與所有雲端資料，已分享的行程連結也會失效，無法復原。建議先匯出備份。確定要刪除嗎？", [user.email ?? "這個帳號"]), confirmText: translateUi("永久刪除帳號"), danger: true });
    if (!ok) return;
    try {
      await deleteAccount();
      await signOut();
      toast(translateUi("帳號已刪除"));
    } catch (err) {
      toast(translateUi("刪除失敗：@0@", [err.message]), { type: "error" });
    }
  }
}

function perk(ic, text) {
  return h("li", null, icon(ic), h("span", null, text));
}
