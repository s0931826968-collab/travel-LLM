import { translateUi } from "../core/i18n.js";
import { h, icon, img, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { confirmDialog } from "../core/modal.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { emptyState } from "../components/states.js";
import { countdownText, daysUntil, money, shortDate } from "../lib/format.js";
import { displayDestination, displayTripTitle } from "../lib/tripTitle.js";
import { activityCount, projectTrip } from "../lib/trip.js";
import { SyncBanner } from "../components/account.js";
import { shareTrip } from "../components/shareTrip.js";

export async function render(page) {
  const dests = await api.destinations().catch(() => []);
  const byId = new Map(dests.map((d) => [d.id, d]));
  const listEl = h("div");
  const destinationOf = (trip) => byId.get(trip.plan?.destinationId);
  const titleOf = (trip) => displayTripTitle(trip, destinationOf(trip));


  mount(
    page,
    h("div", { class: "container" },
      h("header", { class: "page-head page-head-row" },
        h("div", null, h("h1", { style: { fontSize: "var(--fs-h2)" } }, translateUi("我的行程")), h("p", null, translateUi("未登入時，行程只存在這台裝置的瀏覽器中。"))),
        h("a", { class: "btn btn-accent", href: "#/planner" }, icon("plus"), translateUi("規劃新行程")),
      ),
      SyncBanner(translateUi("登入後，行程、預算與行李清單會存到雲端，換電腦或手機也能繼續編輯。")),
      listEl,
    ),
  );
  draw();
  const unsub = store.subscribe((k) => (k === "trips" || k === "*") && draw());
  return unsub;


  function cover(trip) {
    const d = trip.plan?.destinationId ? byId.get(trip.plan.destinationId) : null;
    const imgUrl = d?.image?.url ?? trip.plan?.days?.flatMap((x) => x.activities).find((a) => a.imageUrl)?.imageUrl;
    return img({ src: imgUrl, alt: "", fallbackText: displayDestination(trip.plan, d) || titleOf(trip), fallbackIcon: "plane" });
  }

  function draw() {
    const trips = [...store.get().trips].sort((a, b) => {
      // 即將出發的排前面，其餘依更新時間
      const da = daysUntil(a.startDate);
      const db = daysUntil(b.startDate);
      const fa = da != null && da >= 0;
      const fb = db != null && db >= 0;
      if (fa && fb) return da - db;
      if (fa !== fb) return fa ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    if (!trips.length) {
      mount(listEl, emptyState({ iconName: "calendar-days", title: translateUi("還沒有任何行程"), text: translateUi("讓 AI 幫你排一份，或從景點頁把喜歡的地方加入行程。"), action: h("a", { class: "btn btn-primary", href: "#/planner" }, icon("sparkles"), translateUi("開始規劃")) }));
      return;
    }
    mount(
      listEl,
      h("div", { class: "grid-cards" },
        trips.map((t) => {
          const days = t.plan?.days?.length ?? 0;
          const est = t.plan ? projectTrip(t.plan, t.travelers, t.budget?.expenses ?? []).total || t.plan.estimatedBudget || null : null;
          const spent = (t.budget?.expenses ?? []).reduce((s, e) => s + e.amount, 0);
          return h("article", { class: "dest-card trip-card" },
            h("div", { class: "media" }, cover(t)),
            h("div", { class: "body" },
              h("span", { class: "countdown small" }, countdownText(t.startDate, days || 1)),
              h("h3", null, h("a", { href: `#/planner?trip=${t.id}` }, titleOf(t))),
              h("div", { class: "facts" },
                h("span", null, icon("calendar"), t.startDate ? shortDate(t.startDate) : translateUi("未設定日期")),
                h("span", null, icon("sun"), days ? translateUi("@0@ 天", [days]) : translateUi("尚未產生行程")),
                h("span", null, icon("map-pin"), translateUi("@0@ 個地點", [t.plan ? activityCount(t.plan) : 0])),
                h("span", null, icon("users"), translateUi("@0@ 人", [t.travelers])),
              ),
              h("div", { class: "facts" },
                h("span", null, icon("wallet"), t.budget?.total ? translateUi("預算 @0@", [money(t.budget.total)]) : translateUi("未設定預算")),
                spent ? h("span", null, translateUi("已支出 @0@", [money(spent)])) : null,
                est ? h("span", null, translateUi("AI 估算 @0@", [money(est)])) : null,
              ),
              h("div", { class: "actions", style: { gridTemplateColumns: "1fr auto auto auto" } },
                h("a", { class: "btn btn-sm btn-primary", href: `#/planner?trip=${t.id}` }, icon("pencil"), translateUi("編輯行程")),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("複製 @0@", [titleOf(t)]), title: translateUi("複製"), onClick: () => { const c = store.duplicateTrip(t.id); if (c) toast(translateUi("已複製為「@0@」", [titleOf(c)])); } }, icon("files")),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("分享 @0@", [titleOf(t)]), title: translateUi("分享"), disabled: !t.plan, onClick: () => shareTrip(t) }, icon("share-2")),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": translateUi("刪除 @0@", [titleOf(t)]), title: translateUi("刪除"), onClick: () => remove(t) }, icon("trash-2")),
              ),
            ),
          );
        }),
      ),
    );
  }

  async function remove(t) {
    const ok = await confirmDialog({ title: translateUi("刪除行程"), message: translateUi("確定要刪除「@0@」嗎？包含預算、行李清單與對話紀錄都會一併刪除。", [titleOf(t)]), confirmText: translateUi("刪除"), danger: true });
    if (!ok) return;
    const backup = structuredClone(t);
    store.deleteTrip(t.id);
    toast(translateUi("已刪除「@0@」", [titleOf(t)]), { action: { label: translateUi("復原"), onClick: () => store.saveTrip(backup) } });
  }
}

