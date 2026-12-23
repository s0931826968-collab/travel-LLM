/**
 * 管理後台（#/admin）：景點新增、查詢、修改、刪除（移到回收桶）、一鍵匯入、首頁精選排序、帳號管理與等級權限。
 * 權限由後端檢查（ADMIN_EMAILS）；這裡的判斷只是決定要顯示什麼。
 */
import { debounce, h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { authEnabled, onAuthChange } from "../core/auth.js";
import { onAccount } from "../core/cloudSync.js";
import { confirmDialog } from "../core/modal.js";
import { toast } from "../core/toast.js";
import { login } from "../components/account.js";
import { openDestinationEditor } from "../components/adminEditor.js";
import { DestinationCard } from "../components/destinationCard.js";
import { emptyState, errorState } from "../components/states.js";
import { CONTINENTS, continentOf } from "../../../shared/taxonomy.js";
import { ImportPanel } from "./adminImport.js";
import { SystemPanel } from "./adminSystem.js";
import { TiersPanel, UsersPanel } from "./adminUsers.js";

const MAX_FEATURED = 24;
const TABS = [
  { id: "list", label: "景點管理", icon: "list" },
  { id: "import", label: "一鍵匯入", icon: "sparkles" },
  { id: "featured", label: "首頁精選", icon: "star" },
  { id: "trash", label: "回收桶", icon: "trash-2" },
  { id: "users", label: "帳號管理", icon: "users" },
  { id: "tiers", label: "等級權限", icon: "shield-check", owner: true },
  { id: "system", label: "系統狀態", icon: "activity" },
];
const dateTime = (ms) => (ms ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms)) : "—");

export async function render(page, _params, query) {
  let user;
  let account;
  let tab = TABS.some((t) => t.id === query.tab) ? query.tab : "list";
  let items = null;
  let trashItems = null;
  let loadError = null;
  let q = "";
  let continent = "";
  let featuredDraft = null; // 首頁精選：尚未儲存的排序
  let loading = false;
  let usersPanel = null; // 帳號管理、等級權限各自載入資料，切換分頁時保留
  let tiersPanel = null;
  let systemPanel = null; // 系統狀態：有「重新整理」按鈕
  let importPanel = null; // 一鍵匯入：保留搜尋結果，切換分頁回來還在

  const body = h("div", { class: "admin" });
  mount(page, h("div", { class: "container" }, h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, "管理後台"), h("p", null, "管理景點資料、首頁「精選目的地」、會員帳號與等級權限。修改會立即反映在網站與 AI 回答。")), body));

  const savedFeatured = () => items.filter((d) => d.featured).sort((a, b) => (a.featuredOrder ?? 999) - (b.featuredOrder ?? 999)).map((d) => d.id);
  const featuredIds = () => featuredDraft ?? savedFeatured();
  const byId = (id) => items.find((d) => d.id === id);
  const thumb = (d) => h("div", { class: "admin-thumb" }, img({ src: d.image?.url, alt: "", fallbackIcon: "image-off" }));

  const offs = [
    onAuthChange((u) => { user = u; gate(); }),
    onAccount((a) => { account = a; gate(); }),
  ];
  return () => offs.forEach((off) => off());

  /* ---------------- 權限 ---------------- */
  function gate() {
    if (user === undefined) return mount(body, h("div", { class: "card card-pad skeleton", style: { height: "240px" } }));
    if (!authEnabled()) return mount(body, h("div", { class: "alert warn" }, icon("info"), h("span", null, "網站尚未設定 Google 登入，無法使用管理後台。")));
    if (!user) return mount(body, emptyState({ iconName: "lock", title: "請先登入", text: "用管理員的 Google 帳號登入後才能使用管理後台。", action: h("button", { class: "btn btn-primary", type: "button", onClick: login }, icon("log-in"), "用 Google 登入") }));
    if (!account) return mount(body, h("div", { class: "card card-pad skeleton", style: { height: "240px" } }));
    if (!account.isAdmin) return mount(body, emptyState({ iconName: "shield-x", title: "你沒有管理權限", text: `目前登入的是 ${user.email ?? "這個帳號"}。管理員名單設定在伺服器的 ADMIN_EMAILS 環境變數。` }));
    if (!items && !loading && !loadError) load();
    draw();
  }

  async function load() {
    loading = true;
    loadError = null;
    draw();
    try {
      [items, trashItems] = await Promise.all([api.admin.list(), api.admin.trash()]);
      featuredDraft = null;
      api.destinations({ refresh: true }).catch(() => {}); // 讓網站其他頁面拿到最新資料
    } catch (err) {
      loadError = err;
    } finally {
      loading = false;
      draw();
    }
  }

  /* ---------------- 畫面 ---------------- */
  function draw() {
    if (!account?.isAdmin) return;
    const tabs = h("div", { class: "tabs admin-tabs", role: "tablist", "aria-label": "管理項目" },
      TABS.filter((t) => !t.owner || account.adminRole === "owner").map((t) => h("button", {
        class: "tab",
        type: "button",
        role: "tab",
        "aria-selected": String(tab === t.id),
        onClick: () => { tab = t.id; history.replaceState(null, "", `#/admin?tab=${t.id}`); draw(); },
      }, icon(t.icon), t.label, t.id === "trash" && trashItems?.length ? h("span", { class: "admin-count" }, String(trashItems.length)) : null,
      t.id === "featured" && items ? h("span", { class: "admin-count" }, String(featuredIds().length)) : null)),
    );
    let content;
    if (tab === "users") content = usersPanel ??= UsersPanel({ me: user, isOwner: account.adminRole === "owner" });
    else if (tab === "tiers") content = account.adminRole === "owner" ? (tiersPanel ??= TiersPanel()) : listView();
    else if (tab === "system") content = systemPanel ??= SystemPanel({ isOwner: account.adminRole === "owner" });
    else if (tab === "import") content = importPanel ??= ImportPanel({ onImported: () => load() });
    else if (loadError) content = errorState({ message: loadError.message, onRetry: load });
    else if (!items) content = h("div", { class: "card card-pad skeleton", style: { height: "320px" } });
    else content = tab === "featured" ? featuredView() : tab === "trash" ? trashView() : listView();
    mount(body, tabs, content);
    refreshIcons(body);
  }

  /* ---------- 景點管理 ---------- */
  function listView() {
    const search = h("input", { class: "input", type: "search", placeholder: "搜尋名稱、代碼、國家、城市…", "aria-label": "搜尋景點", value: q });
    search.addEventListener("input", debounce(() => { q = search.value.trim().toLowerCase(); drawRows(); }, 200));
    const contSel = h("select", { class: "select", "aria-label": "洲別", onChange: (e) => { continent = e.target.value; drawRows(); } },
      h("option", { value: "" }, "全部洲別"), CONTINENTS.map((c) => h("option", { value: c.id, selected: c.id === continent }, c.label)));
    const countEl = h("span", { class: "small muted" });
    const rows = h("tbody");
    const table = h("div", { class: "admin-table-wrap" }, h("table", { class: "admin-table admin-dest-table" },
      h("thead", null, h("tr", null, ["照片", "景點", "國家・城市", "首頁精選", "資料", "最後更新", "操作"].map((t) => h("th", { scope: "col" }, t)))),
      rows));

    function drawRows() {
      const list = items
        .filter((d) => !continent || continentOf(d.country) === continent)
        .filter((d) => !q || `${d.name} ${d.id} ${d.country} ${d.city} ${(d.tags ?? []).join(" ")}`.toLowerCase().includes(q))
        .sort((a, b) => a.country.localeCompare(b.country, "zh-Hant") || a.name.localeCompare(b.name, "zh-Hant"));
      countEl.textContent = `共 ${list.length} 個景點`;
      const fids = featuredIds();
      mount(rows, list.length ? list.map((d) => h("tr", null,
        h("td", null, thumb(d)),
        h("td", null, h("a", { href: `#/destination/${encodeURIComponent(d.id)}`, class: "admin-name" }, d.name), h("div", { class: "xs muted" }, d.id)),
        h("td", null, `${d.country}・${d.city}`),
        h("td", null, h("button", {
          class: ["icon-btn sm admin-star", fids.includes(d.id) && "on"],
          type: "button",
          "aria-pressed": String(fids.includes(d.id)),
          "aria-label": fids.includes(d.id) ? `從首頁精選移除 ${d.name}` : `加入首頁精選 ${d.name}`,
          title: fids.includes(d.id) ? `首頁精選第 ${fids.indexOf(d.id) + 1} 個` : "加入首頁精選",
          onClick: () => toggleFeatured(d.id),
        }, icon("star"), fids.includes(d.id) ? h("span", { class: "admin-star-no" }, String(fids.indexOf(d.id) + 1)) : null)),
        h("td", null, h("div", { class: "admin-flags" },
          h("span", { class: `tag ${d.location ? "" : "warn"}` }, d.location ? "有座標" : "缺座標"),
          h("span", { class: `tag ${d.image ? "" : "warn"}` }, d.image ? "有照片" : "缺照片"),
          !d.bestSeason && !d.months?.length ? h("span", { class: "tag neutral", title: "最佳季節、適合月份尚未填寫" }, "待補資料") : null)),
        h("td", { class: "xs muted" }, dateTime(d.updatedAt)),
        h("td", null, h("div", { class: "admin-actions" },
          h("button", { class: "btn btn-sm", type: "button", onClick: () => edit(d) }, icon("pencil"), "編輯"),
          h("button", { class: "btn btn-sm btn-danger", type: "button", onClick: () => remove(d) }, icon("trash-2"), "刪除"))),
      )) : h("tr", null, h("td", { colspan: 7 }, h("p", { class: "muted", style: { textAlign: "center", padding: "24px" } }, "沒有符合的景點"))));
    }
    drawRows();
    return h("section", { class: "card card-pad" },
      h("div", { class: "admin-toolbar" }, search, contSel, countEl,
        h("button", { class: "btn btn-primary", type: "button", onClick: () => edit(null) }, icon("plus"), "新增景點")),
      table);
  }

  function edit(item) {
    openDestinationEditor({ item, existingIds: new Set([...items.map((d) => d.id), ...(trashItems ?? []).map((d) => d.id)]), existing: items, onSaved: () => load() });
  }

  async function remove(d) {
    const ok = await confirmDialog({ title: "刪除景點", message: `把「${d.name}」移到回收桶？網站與 AI 回答將不再使用它，之後可以在回收桶還原。`, confirmText: "移到回收桶", danger: true });
    if (!ok) return;
    try {
      await api.admin.remove(d.id);
      toast(`已把「${d.name}」移到回收桶`);
      load();
    } catch (err) {
      toast(`刪除失敗：${err.message}`, { type: "error" });
    }
  }

  async function toggleFeatured(id) {
    const cur = featuredIds();
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    if (next.length > MAX_FEATURED) return toast(`首頁精選最多 ${MAX_FEATURED} 個`, { type: "error" });
    await saveFeatured(next);
  }

  async function saveFeatured(ids) {
    try {
      await api.admin.setFeatured(ids);
      toast(ids.length ? `首頁精選已更新（${ids.length} 個）` : "已清空首頁精選，首頁改為自動挑選");
      load();
    } catch (err) {
      toast(`儲存失敗：${err.message}`, { type: "error" });
    }
  }

  /* ---------- 首頁精選 ---------- */
  function featuredView() {
    const ids = featuredIds();
    const dirty = featuredDraft && featuredDraft.join() !== savedFeatured().join();
    const setDraft = (next) => { featuredDraft = next; draw(); };
    const move = (i, delta) => { const next = [...ids]; [next[i], next[i + delta]] = [next[i + delta], next[i]]; setDraft(next); };
    const others = items.filter((d) => !ids.includes(d.id)).sort((a, b) => a.country.localeCompare(b.country, "zh-Hant") || a.name.localeCompare(b.name, "zh-Hant"));
    const addSel = h("select", { class: "select", "aria-label": "選擇要加入的景點" }, h("option", { value: "" }, "選擇要加入的景點…"), others.map((d) => h("option", { value: d.id }, `${d.country}・${d.name}`)));

    return h("div", { class: "admin-featured" },
      h("section", { class: "card card-pad" },
        h("div", { class: "admin-toolbar" },
          h("p", { class: "small muted", style: { marginRight: "auto" } }, ids.length ? `首頁「精選目的地」會依這個順序顯示前 8 個（共 ${ids.length} 個，最多 ${MAX_FEATURED} 個）。` : "目前沒有設定精選，首頁會自動挑選有照片的景點。"),
          addSel,
          h("button", { class: "btn", type: "button", onClick: () => { if (!addSel.value) return; if (ids.length >= MAX_FEATURED) return toast(`最多 ${MAX_FEATURED} 個`, { type: "error" }); setDraft([...ids, addSel.value]); } }, icon("plus"), "加入"),
        ),
        ids.length
          ? h("ol", { class: "admin-featured-list" }, ids.map((id, i) => {
              const d = byId(id);
              if (!d) return null;
              return h("li", null,
                h("span", { class: "admin-order" }, String(i + 1)),
                thumb(d),
                h("div", { class: "admin-featured-name" }, h("b", null, d.name), h("span", { class: "xs muted" }, `${d.country}・${d.city}`), !d.image ? h("span", { class: "tag warn" }, "缺照片") : null),
                h("div", { class: "admin-actions" },
                  h("button", { class: "icon-btn sm", type: "button", "aria-label": `上移 ${d.name}`, disabled: i === 0, onClick: () => move(i, -1) }, icon("arrow-up")),
                  h("button", { class: "icon-btn sm", type: "button", "aria-label": `下移 ${d.name}`, disabled: i === ids.length - 1, onClick: () => move(i, 1) }, icon("arrow-down")),
                  h("button", { class: "icon-btn sm", type: "button", "aria-label": `從精選移除 ${d.name}`, onClick: () => setDraft(ids.filter((x) => x !== id)) }, icon("x"))),
              );
            }))
          : emptyState({ iconName: "star", title: "還沒有精選景點", text: "從上方選擇景點加入，或在「景點管理」點星號。" }),
        h("div", { class: "admin-save-bar" },
          dirty ? h("span", { class: "small", style: { color: "var(--color-warning)" } }, "有尚未儲存的變更") : h("span", { class: "small muted" }, "已儲存"),
          h("button", { class: "btn", type: "button", disabled: !dirty, onClick: () => setDraft(null) }, "復原"),
          h("button", { class: "btn btn-primary", type: "button", disabled: !dirty, onClick: () => saveFeatured(ids) }, icon("save"), "儲存精選"),
        ),
      ),
      ids.length
        ? h("section", null, h("h2", { class: "admin-preview-title" }, "首頁預覽（前 8 個）"), h("div", { class: "grid-cards" }, ids.slice(0, 8).map(byId).filter(Boolean).map((d) => DestinationCard(d))))
        : null,
    );
  }

  /* ---------- 回收桶 ---------- */
  function trashView() {
    if (!trashItems?.length) return h("section", { class: "card card-pad" }, emptyState({ iconName: "trash-2", title: "回收桶是空的", text: "刪除的景點會先放在這裡，可以隨時還原。" }));
    return h("section", { class: "card card-pad" },
      h("p", { class: "small muted" }, "刪除的景點保留在這裡（含 AI 檢索用的資料），還原後立即回到網站。"),
      h("ul", { class: "admin-trash" }, trashItems.map((d) => h("li", null,
        thumb(d),
        h("div", { class: "admin-featured-name" }, h("b", null, d.name), h("span", { class: "xs muted" }, `${d.id}｜${d.country}・${d.city}｜刪除於 ${dateTime(d.deletedAt)}`)),
        h("button", { class: "btn btn-sm", type: "button", onClick: () => restore(d) }, icon("undo-2"), "還原"),
      ))));
  }

  async function restore(d) {
    try {
      await api.admin.restore(d.id);
      toast(`已還原「${d.name}」`);
      load();
    } catch (err) {
      toast(`還原失敗：${err.message}`, { type: "error" });
    }
  }
}
