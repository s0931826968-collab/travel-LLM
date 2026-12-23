import { h, icon, img, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { confirmDialog } from "../core/modal.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { emptyState } from "../components/states.js";
import { countdownText, daysUntil, money, shortDate } from "../lib/format.js";
import { shareOrCopy, shareUrl } from "../lib/share.js";
import { activityCount, projectTrip } from "../lib/trip.js";
import { SyncBanner } from "../components/account.js";
import { allow } from "../components/featureGate.js";

export async function render(page) {
  const dests = await api.destinations().catch(() => []);
  const byId = new Map(dests.map((d) => [d.id, d]));
  const listEl = h("div");

  mount(
    page,
    h("div", { class: "container" },
      h("header", { class: "page-head page-head-row" },
        h("div", null, h("h1", { style: { fontSize: "var(--fs-h2)" } }, "我的行程"), h("p", null, "未登入時，行程只存在這台裝置的瀏覽器中。")),
        h("a", { class: "btn btn-accent", href: "#/planner" }, icon("plus"), "規劃新行程"),
      ),
      SyncBanner("登入後，行程、預算與行李清單會存到雲端，換電腦或手機也能繼續編輯。"),
      listEl,
    ),
  );
  draw();
  const unsub = store.subscribe((k) => (k === "trips" || k === "*") && draw());
  return unsub;

  function cover(trip) {
    const d = trip.plan?.destinationId ? byId.get(trip.plan.destinationId) : null;
    const imgUrl = d?.image?.url ?? trip.plan?.days?.flatMap((x) => x.activities).find((a) => a.imageUrl)?.imageUrl;
    return img({ src: imgUrl, alt: "", fallbackText: trip.plan?.destination ?? trip.name, fallbackIcon: "plane" });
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
      mount(listEl, emptyState({ iconName: "calendar-days", title: "還沒有任何行程", text: "讓 AI 幫你排一份，或從景點頁把喜歡的地方加入行程。", action: h("a", { class: "btn btn-primary", href: "#/planner" }, icon("sparkles"), "開始規劃") }));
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
              h("h3", null, h("a", { href: `#/planner?trip=${t.id}` }, t.name)),
              h("div", { class: "facts" },
                h("span", null, icon("calendar"), t.startDate ? shortDate(t.startDate) : "未設定日期"),
                h("span", null, icon("sun"), days ? `${days} 天` : "尚未產生行程"),
                h("span", null, icon("map-pin"), `${t.plan ? activityCount(t.plan) : 0} 個地點`),
                h("span", null, icon("users"), `${t.travelers} 人`),
              ),
              h("div", { class: "facts" },
                h("span", null, icon("wallet"), t.budget?.total ? `預算 ${money(t.budget.total)}` : "未設定預算"),
                spent ? h("span", null, `已支出 ${money(spent)}`) : null,
                est ? h("span", null, `AI 估算 ${money(est)}`) : null,
              ),
              h("div", { class: "actions", style: { gridTemplateColumns: "1fr auto auto auto" } },
                h("a", { class: "btn btn-sm btn-primary", href: `#/planner?trip=${t.id}` }, icon("pencil"), "編輯行程"),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": `複製 ${t.name}`, title: "複製", onClick: () => { const c = store.duplicateTrip(t.id); if (c) toast(`已複製為「${c.name}」`); } }, icon("files")),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": `分享 ${t.name}`, title: "分享", disabled: !t.plan, onClick: () => share(t) }, icon("share-2")),
                h("button", { class: "icon-btn sm", type: "button", "aria-label": `刪除 ${t.name}`, title: "刪除", onClick: () => remove(t) }, icon("trash-2")),
              ),
            ),
          );
        }),
      ),
    );
  }

  async function share(t) {
    if (!allow("share")) return;
    const url = await shareUrl(t);
    const r = await shareOrCopy({ title: t.name, text: t.name, url });
    if (r === "copied") toast("已複製分享連結（不含預算與清單）");
    else if (r === "failed") toast("無法分享", { type: "error" });
  }

  async function remove(t) {
    const ok = await confirmDialog({ title: "刪除行程", message: `確定要刪除「${t.name}」嗎？包含預算、行李清單與對話紀錄都會一併刪除。`, confirmText: "刪除", danger: true });
    if (!ok) return;
    const backup = structuredClone(t);
    store.deleteTrip(t.id);
    toast(`已刪除「${t.name}」`, { action: { label: "復原", onClick: () => store.saveTrip(backup) } });
  }
}

