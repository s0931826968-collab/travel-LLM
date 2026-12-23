import { h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, labelOf, placeOf } from "../../../shared/taxonomy.js";
import { DestinationCard, askAiHref, planAiHref } from "../components/destinationCard.js";
import { FavoriteButton } from "../components/favoriteButton.js";
import { errorState } from "../components/states.js";
import { openTripPicker } from "../components/tripPicker.js";
import { TravelMap } from "../components/travelMap.js";
import { WeatherWidget } from "../components/weather.js";
import { daysRange, haversineKm } from "../lib/format.js";
import { shareOrCopy } from "../lib/share.js";
import { activityFromDestination } from "../lib/trip.js";

const MISSING = "資料庫尚無此資訊，出發前請至官方網站確認";

export async function render(page, { id }) {
  let map = null;
  let observer = null;
  mount(page, h("div", { class: "skeleton", style: { height: "56vh", borderRadius: "0 0 24px 24px" } }), h("div", { class: "container", style: { paddingTop: "32px", display: "grid", gap: "12px" } }, h("div", { class: "skeleton", style: { height: "24px", width: "40%" } }), h("div", { class: "skeleton", style: { height: "120px" } })));

  let d;
  let all;
  try {
    [d, all] = await Promise.all([api.destination(id), api.destinations().catch(() => [])]);
  } catch (err) {
    mount(page, h("div", { class: "container", style: { paddingTop: "48px" } }, errorState({ title: err.status === 404 ? "找不到這個景點" : "載入失敗", message: err.status === 404 ? "這個景點可能已被移除。" : err.message, onRetry: err.status === 404 ? null : () => render(page, { id }) }), h("p", { style: { textAlign: "center" } }, h("a", { href: "#/explore" }, "回到探索景點"))));
    return;
  }
  const place = placeOf(d.country);
  store.addRecent(d.id);
  document.title = `${d.name}｜旅途小幫手`;

  const others = all.filter((x) => x.id !== d.id);
  const nearby = d.location
    ? others.filter((x) => x.location).map((x) => ({ d: x, km: haversineKm(d.location, x.location) })).sort((a, b) => a.km - b.km).slice(0, 3)
    : [];
  const similar = others
    .map((x) => {
      const shared = [...new Set([...(x.categories ?? []).filter((c) => d.categories?.includes(c)), ...(x.tags ?? []).filter((t) => d.tags?.includes(t))])];
      return { d: x, score: shared.length, shared };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const share = async () => {
    const r = await shareOrCopy({ title: `${d.name}｜旅途小幫手`, text: d.description.slice(0, 80), url: location.href });
    if (r === "copied") toast("已複製景點連結");
    else if (r === "failed") toast("無法分享，請手動複製網址", { type: "error" });
  };
  const compareBtn = h("button", { class: "btn", type: "button" });
  const syncCompare = () => {
    const on = store.get().compare.includes(d.id);
    compareBtn.setAttribute("aria-pressed", String(on));
    compareBtn.replaceChildren(icon("columns-3"), on ? "已加入比較" : "加入比較");
    refreshIcons(compareBtn);
  };
  compareBtn.addEventListener("click", () => {
    const r = store.toggleCompare(d.id);
    if (!r.ok) toast("最多同時比較 3 個目的地", { type: "info", action: { label: "前往比較", onClick: () => (location.hash = "#/compare") } });
    syncCompare();
  });
  syncCompare();

  const sections = [
    { id: "intro", label: "介紹" },
    { id: "info", label: "實用資訊" },
    { id: "weather", label: "天氣" },
    { id: "map", label: "地圖" },
    { id: "more", label: "推薦" },
  ];
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "頁面段落" }, sections.map((s, i) => h("a", { class: "tab", href: `#/destination/${encodeURIComponent(d.id)}`, role: "tab", "aria-selected": String(i === 0), dataset: { target: s.id }, onClick: (e) => { e.preventDefault(); document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: "smooth" }); } }, s.label)));

  const fact = (iconName, k, v) => h("div", { class: `fact${v ? "" : " missing"}` }, h("span", { class: "k" }, icon(iconName), k), h("span", { class: "v" }, v || MISSING));
  const mapEl = h("div", { class: "detail-map", "data-map-shell": "" });

  mount(
    page,
    h("section", { class: "detail-hero" },
      img({ src: d.image?.url, alt: `${d.name} 的照片`, fallbackText: d.name, fallbackIcon: "mountain", eager: true }),
      h("div", { class: "container" },
        h("nav", { class: "crumbs", "aria-label": "麵包屑" }, h("a", { href: "#/explore" }, "探索景點"), icon("chevron-right"), ...(place.continent ? [h("a", { href: `#/explore?continents=${place.continent.id}` }, place.continent.label), icon("chevron-right")] : []), h("a", { href: `#/explore?countries=${encodeURIComponent(d.country)}` }, d.country), icon("chevron-right"), h("span", null, d.city)),
        h("h1", null, d.name),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "12px" } }, (d.categories ?? []).map((c) => h("span", { class: "tag" }, labelOf(CATEGORIES, c)))),
        h("div", { class: "detail-actions" },
          h("a", { class: "btn btn-accent", href: planAiHref(d) }, icon("sparkles"), "請 AI 規劃行程"),
          FavoriteButton({ id: d.id, name: d.name, variant: "btn" }),
          h("button", { class: "btn", type: "button", onClick: () => openTripPicker({ activities: [activityFromDestination(d)], destination: d }) }, icon("calendar-days"), "加入我的行程"),
          h("button", { class: "btn", type: "button", onClick: share }, icon("share-2"), "分享"),
          h("button", { class: "btn", type: "button", onClick: () => document.getElementById("sec-map")?.scrollIntoView({ behavior: "smooth" }) }, icon("map"), "查看地圖"),
          compareBtn,
        ),
      ),
      d.image ? h("p", { class: "hero-credit" }, "照片 © ", d.image.credit.slice(0, 60), "｜", h("a", { href: d.image.sourceUrl, target: "_blank", rel: "noopener" }, `${d.image.license}（Wikimedia Commons）`)) : null,
    ),
    h("nav", { class: "section-nav", "aria-label": "段落導覽" }, h("div", { class: "container" }, tabs)),
    h("div", { class: "container detail-layout" },
      h("div", { class: "detail-main" },
        h("section", { class: "detail-section", id: "sec-intro" },
          h("h2", null, icon("book-open"), "景點介紹"),
          h("p", { style: { fontSize: "1.0625rem" } }, d.description),
          h("p", { class: "xs muted", style: { marginTop: "8px" } }, h("span", { class: "src db" }, "資料庫"), " 以上內容來自旅途小幫手景點資料庫"),
          d.tags?.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "16px" } }, d.tags.map((t) => h("a", { class: "chip sm", href: `#/explore?tags=${encodeURIComponent(t)}` }, `#${t}`))) : null,
        ),
        h("section", { class: "detail-section", id: "sec-info" },
          h("h2", null, icon("info"), "實用資訊"),
          h("div", { class: "facts-grid" },
            fact("sun", "最佳旅遊季節", d.bestSeason),
            fact("calendar", "建議停留時間", d.days ? daysRange(d.days) : null),
            fact("wallet", "預算等級", d.budget ? labelOf(BUDGET_LEVELS, d.budget) : null),
            fact("users", "適合族群", d.audiences?.length ? d.audiences.map((a) => labelOf(AUDIENCES, a)).join("、") : null),
            fact("clock", "營業時間", null),
            fact("ticket", "門票資訊", null),
            fact("train", "交通方式", null),
          ),
          d.months?.length
            ? h("div", { style: { marginTop: "20px" } }, h("h3", { style: { fontSize: "1rem", marginBottom: "8px" } }, "適合前往的月份"), h("div", { class: "month-strip", role: "list", "aria-label": `適合月份：${d.months.join("、")} 月` }, Array.from({ length: 12 }, (_, i) => h("span", { role: "listitem", class: d.months.includes(i + 1) ? "on" : "" }, `${i + 1}月`))))
            : null,
          d.foods?.length ? h("div", { style: { marginTop: "20px" } }, h("h3", { style: { fontSize: "1rem", marginBottom: "8px" } }, "必吃美食"), h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, d.foods.map((x) => h("span", { class: "tag neutral" }, icon("utensils"), x)))) : null,
          d.tips?.length ? h("div", { style: { marginTop: "20px" } }, h("h3", { style: { fontSize: "1rem", marginBottom: "8px" } }, "旅遊注意事項"), h("ul", { class: "list-check" }, d.tips.map((t) => h("li", null, icon("check"), h("span", null, t))))) : null,
        ),
        h("section", { class: "detail-section", id: "sec-weather" }, h("h2", null, icon("cloud-sun"), "當地天氣"), d.location ? h("div", { class: "card card-pad" }, WeatherWidget({ lat: d.location.lat, lng: d.location.lng, days: 7 })) : h("p", { class: "muted" }, "這個景點沒有座標資料，無法查詢天氣。")),
        h("section", { class: "detail-section", id: "sec-map" },
          h("h2", null, icon("map"), "地圖與附近景點"),
          d.location ? [mapEl, h("p", { class: "xs muted", style: { marginTop: "8px" } }, `座標來源：${d.location.source}`, d.location.sourceUrl ? [" ・ ", h("a", { href: d.location.sourceUrl, target: "_blank", rel: "noopener" }, "在 OpenStreetMap 查看")] : null)] : h("p", { class: "muted" }, "這個景點沒有座標資料。"),
          nearby.length
            ? h("div", { class: "nearby-list", style: { marginTop: "16px" } }, h("h3", { style: { fontSize: "1rem" } }, "附近的資料庫景點"), nearby.map(({ d: x, km }) => h("a", { class: "mag-item", href: `#/destination/${encodeURIComponent(x.id)}`, style: { gridTemplateColumns: "96px 1fr" } }, h("div", { class: "thumb" }, img({ src: x.image?.url, alt: "", fallbackIcon: "mountain" })), h("div", null, h("h4", null, x.name), h("p", { class: "small muted" }, `直線距離約 ${Math.round(km).toLocaleString()} 公里（非實際交通距離）`)))))
            : null,
        ),
        h("section", { class: "detail-section", id: "sec-more" },
          h("h2", null, icon("sparkles"), "相似景點推薦"),
          similar.length ? h("div", { class: "grid-cards", style: { gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" } }, similar.map((x) => DestinationCard(x.d, { reasons: [`同樣有「${x.shared.slice(0, 3).map((s) => labelOf(CATEGORIES, s)).join("、")}」`] }))) : h("p", { class: "muted" }, "資料庫中暫時沒有相似的景點。"),
        ),
      ),
      h("aside", { class: "detail-side" },
        h("div", { class: "card card-pad", style: { display: "grid", gap: "12px" } },
          h("h2", { style: { fontSize: "1.125rem" } }, "準備出發了嗎？"),
          h("p", { class: "small" }, `讓 AI 依照 ${d.name} 的資料，排出每日行程、地圖與預算估算。`),
          h("a", { class: "btn btn-accent btn-block", href: planAiHref(d) }, icon("sparkles"), "請 AI 規劃行程"),
          h("a", { class: "btn btn-block", href: askAiHref(d) }, icon("message-circle"), "詢問 AI 更多資訊"),
          h("button", { class: "btn btn-block", type: "button", onClick: () => openTripPicker({ activities: [activityFromDestination(d)], destination: d }) }, icon("calendar-days"), "加入我的行程"),
        ),
        h("div", { class: "card card-pad small" }, h("p", { class: "muted" }, "資料說明"), h("ul", { class: "list-check", style: { marginTop: "8px" } }, h("li", null, h("span", { class: "src db" }, "資料庫"), h("span", null, "景點介紹、季節、預算等級")), h("li", null, h("span", { class: "src live" }, "即時資料"), h("span", null, "天氣（Open-Meteo）")), h("li", null, h("span", { class: "src ai" }, "AI"), h("span", null, "行程與費用估算，僅供參考")))),
      ),
    ),
  );

  if (d.location) {
    map = new TravelMap(mapEl);
    map.setDestinations([d, ...nearby.map((x) => x.d)], { highlightId: d.id });
  }

  // 捲動時更新段落導覽的選取狀態
  observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const sid = e.target.id.replace("sec-", "");
        tabs.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.target === sid)));
      }
    },
    { rootMargin: "-40% 0px -55% 0px" },
  );
  sections.forEach((s) => {
    const el = document.getElementById(`sec-${s.id}`);
    if (el) observer.observe(el);
  });

  return () => {
    map?.destroy();
    observer?.disconnect();
    document.title = "旅途小幫手｜AI 智慧旅遊規劃";
  };
}
