import { englishLabel, translateUi } from "../core/i18n.js";
import { debounce, h, icon, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { confirmDialog, promptDialog } from "../core/modal.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { DestinationCard } from "../components/destinationCard.js";
import { cardSkeletons, emptyState, errorState } from "../components/states.js";
import { openTripPicker } from "../components/tripPicker.js";
import { activityFromDestination } from "../lib/trip.js";
import { SyncBanner } from "../components/account.js";

export async function render(page) {
  let dests = [];
  let q = "";
  let listFilter = "all";
  let selecting = false;
  const selected = new Set();

  const search = h("input", { class: "input", type: "search", placeholder: translateUi("搜尋收藏…"), "aria-label": translateUi("搜尋收藏"), style: { maxWidth: "320px" } });
  search.addEventListener("input", debounce(() => { q = search.value.trim().toLowerCase(); draw(); }, 200));
  const toolbar = h("div", { class: "fav-toolbar" });
  const body = h("div", null, h("div", { class: "grid-cards" }, cardSkeletons(4)));

  mount(page, h("div", { class: "container" }, h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, translateUi("我的收藏")), h("p", null, translateUi("收藏的景點依國家分類，也可以建立自己的收藏清單，或一次加入行程。"))), SyncBanner(translateUi("登入後，收藏與收藏清單會存到雲端，在不同裝置都看得到。")), toolbar, body));

  try {
    dests = await api.destinations();
  } catch (err) {
    mount(body, errorState({ message: err.message, onRetry: () => render(page) }));
    return;
  }
  draw();
  const unsub = store.subscribe((k) => (k === "favorites" || k === "lists" || k === "*") && draw());
  return unsub;

  function draw() {
    const s = store.get();
    const favs = s.favorites.map((id) => dests.find((d) => d.id === id)).filter(Boolean);
    const list = s.lists.find((l) => l.id === listFilter);
    if (listFilter !== "all" && !list) listFilter = "all";
    let items = list ? favs.filter((d) => list.ids.includes(d.id)) : favs;
    if (q) items = items.filter((d) => [d.name, d.country, d.city, ...(d.tags ?? [])].flatMap((v) => [v, englishLabel(v)]).join(" ").toLowerCase().includes(q));
    for (const id of [...selected]) if (!favs.some((d) => d.id === id)) selected.delete(id);

    mount(
      toolbar,
      search,
      h("div", { class: "chip-row", role: "toolbar", "aria-label": translateUi("收藏清單") },
        h("button", { class: "chip sm", type: "button", "aria-pressed": String(listFilter === "all"), onClick: () => { listFilter = "all"; draw(); } }, translateUi("全部 @0@", [favs.length])),
        s.lists.map((l) => h("button", { class: "chip sm", type: "button", "aria-pressed": String(listFilter === l.id), onClick: () => { listFilter = l.id; draw(); } }, icon("folder"), `${l.name} ${l.ids.filter((id) => s.favorites.includes(id)).length}`)),
        h("button", { class: "chip sm", type: "button", onClick: newList }, icon("folder-plus"), translateUi("新增清單")),
      ),
      list ? h("button", { class: "btn btn-ghost btn-sm btn-danger", type: "button", onClick: () => removeList(list) }, icon("trash-2"), translateUi("刪除此清單")) : null,
      favs.length
        ? h("button", { class: "btn btn-sm", type: "button", "aria-pressed": String(selecting), onClick: () => { selecting = !selecting; selected.clear(); draw(); } }, icon("list-checks"), selecting ? translateUi("取消選取") : translateUi("選取多個"))
        : null,
      selecting
        ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
            h("span", { class: "small" }, translateUi("已選 @0@ 個", [selected.size])),
            h("button", { class: "btn btn-sm btn-primary", type: "button", disabled: !selected.size, onClick: batchAddToTrip }, icon("calendar-days"), translateUi("加入行程")),
            s.lists.length ? h("select", { class: "select", style: { width: "auto", minHeight: "36px" }, "aria-label": translateUi("加入收藏清單"), disabled: !selected.size, onChange: (e) => { if (e.target.value) { store.addToList(e.target.value, [...selected]); toast(translateUi("已加入清單")); e.target.value = ""; } } }, h("option", { value: "" }, translateUi("加入清單…")), s.lists.map((l) => h("option", { value: l.id }, l.name))) : null,
          )
        : null,
    );

    if (!favs.length) {
      mount(body, emptyState({ iconName: "heart", title: translateUi("還沒有收藏任何景點"), text: translateUi("在景點卡片右上角點愛心，就會出現在這裡。"), action: h("a", { class: "btn btn-primary", href: "#/explore" }, translateUi("去探索景點")) }));
      return;
    }
    if (!items.length) {
      mount(body, emptyState({ iconName: "search", title: list ? translateUi("「@0@」裡還沒有符合的景點", [list.name]) : translateUi("找不到符合的收藏"), text: list ? translateUi("用「選取多個」把收藏加入這個清單。") : translateUi("換個關鍵字試試。") }));
      return;
    }
    const groups = new Map();
    for (const d of items) groups.set(d.country, [...(groups.get(d.country) ?? []), d]);
    mount(
      body,
      [...groups.entries()].map(([country, ds]) =>
        h("section", { class: "fav-group" },
          h("h2", null, icon("map-pin"), country, h("span", { class: "small muted" }, translateUi("@0@ 個", [ds.length]))),
          h("div", { class: "grid-cards" }, ds.map((d) => {
            const card = DestinationCard(d);
            if (selecting) {
              const cb = h("input", { type: "checkbox", class: "select-mark", checked: selected.has(d.id), "aria-label": translateUi("選取 @0@", [d.name]), onChange: (e) => { e.target.checked ? selected.add(d.id) : selected.delete(d.id); draw(); } });
              card.prepend(cb);
            }
            return card;
          })),
        ),
      ),
    );
  }

  async function newList() {
    const name = await promptDialog({ title: translateUi("新增收藏清單"), label: translateUi("清單名稱"), placeholder: translateUi("例如：明年想去") });
    if (!name) return;
    const l = store.createList(name);
    listFilter = l.id;
    toast(translateUi("已建立清單「@0@」", [l.name]));
    draw();
  }

  async function removeList(list) {
    const ok = await confirmDialog({ title: translateUi("刪除清單"), message: translateUi("確定刪除「@0@」？收藏的景點不會被刪除。", [list.name]), confirmText: translateUi("刪除"), danger: true });
    if (!ok) return;
    store.deleteList(list.id);
    listFilter = "all";
    draw();
  }

  function batchAddToTrip() {
    const picked = [...selected].map((id) => dests.find((d) => d.id === id)).filter(Boolean);
    openTripPicker({ activities: picked.map(activityFromDestination), title: translateUi("把 @0@ 個景點加入行程", [picked.length]), destination: picked.length === 1 ? picked[0] : null });
  }
}
