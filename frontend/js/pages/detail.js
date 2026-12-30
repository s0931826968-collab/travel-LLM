import { hasUntranslatedCatalogText, listSeparator, monthLabel, translateUi } from "../core/i18n.js";
import { h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, labelOf as rawLabelOf, placeOf } from "../../../shared/taxonomy.js";
import { DestinationCard, askAiHref, planAiHref } from "../components/destinationCard.js";
import { FavoriteButton } from "../components/favoriteButton.js";
import { errorState } from "../components/states.js";
import { openTripPicker } from "../components/tripPicker.js";
import { TravelMap } from "../components/travelMap.js";
import { WeatherWidget } from "../components/weather.js";
import { daysRange, haversineKm } from "../lib/format.js";
import { shareOrCopy } from "../lib/share.js";
import { activityFromDestination } from "../lib/trip.js";

const labelOf = (list, id) => translateUi(rawLabelOf(list, id));

const MISSING = translateUi("資料庫尚無此資訊，出發前請至官方網站確認");

export async function render(page, { id }) {
  let map = null;
  let observer = null;
  mount(page, h("div", { class: "skeleton", style: { height: "56vh", borderRadius: "0 0 24px 24px" } }), h("div", { class: "container", style: { paddingTop: "32px", display: "grid", gap: "12px" } }, h("div", { class: "skeleton", style: { height: "24px", width: "40%" } }), h("div", { class: "skeleton", style: { height: "120px" } })));

  let d;
  let all;
  try {
    [d, all] = await Promise.all([api.destination(id), api.destinations().catch(() => [])]);
  } catch (err) {
    mount(page, h("div", { class: "container", style: { paddingTop: "48px" } }, errorState({ title: err.status === 404 ? translateUi("找不到這個景點") : translateUi("載入失敗"), message: err.status === 404 ? translateUi("這個景點可能已被移除。") : err.message, onRetry: err.status === 404 ? null : () => render(page, { id }) }), h("p", { style: { textAlign: "center" } }, h("a", { href: "#/explore" }, translateUi("回到探索景點")))));
    return;
  }
  const place = placeOf(d.country);
  const wikiTitle = d.description.match(/（介紹摘自維基百科「([^」]+)」條目，依 CC BY-SA 4\.0 授權）$/)?.[1];
  store.addRecent(d.id);
  document.title = translateUi("@0@｜旅途小幫手", [translateUi(d.name)]);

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
    const r = await shareOrCopy({ title: translateUi("@0@｜旅途小幫手", [translateUi(d.name)]), text: translateUi(d.description).slice(0, 160), url: location.href });
    if (r === "copied") toast(translateUi("已複製景點連結"));
    else if (r === "failed") toast(translateUi("無法分享，請手動複製網址"), { type: "error" });
  };
  const compareBtn = h("button", { class: "btn", type: "button" });
  const syncCompare = () => {
    const on = store.get().compare.includes(d.id);
    compareBtn.setAttribute("aria-pressed", String(on));
    compareBtn.replaceChildren(icon("columns-3"), on ? translateUi("已加入比較") : translateUi("加入比較"));
    refreshIcons(compareBtn);
  };
  compareBtn.addEventListener("click", () => {
    const r = store.toggleCompare(d.id);
    if (!r.ok) toast(translateUi("最多同時比較 3 個目的地"), { type: "info", action: { label: translateUi("前往比較"), onClick: () => (location.hash = "#/compare") } });
    syncCompare();
  });
  syncCompare();

  const sections = [
    { id: "intro", label: translateUi("介紹") },
    { id: "info", label: translateUi("實用資訊") },
    { id: "weather", label: translateUi("天氣") },
    { id: "map", label: translateUi("地圖") },
    { id: "more", label: translateUi("推薦") },
  ];
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": translateUi("頁面段落") }, sections.map((s, i) => h("a", { class: "tab", href: `#/destination/${encodeURIComponent(d.id)}`, role: "tab", "aria-selected": String(i === 0), dataset: { target: s.id }, onClick: (e) => { e.preventDefault(); document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: "smooth" }); } }, s.label)));

  const fact = (iconName, k, v) => h("div", { class: `fact${v ? "" : " missing"}` }, h("span", { class: "k" }, icon(iconName), k), h("span", { class: "v" }, v || MISSING));
  const mapEl = h("div", { class: "detail-map", "data-map-shell": "" });

  mount(
    page,
    h("section", { class: "detail-hero" },
      img({ src: d.image?.url, alt: translateUi("@0@ 的照片", [translateUi(d.name)]), fallbackText: translateUi(d.name), fallbackIcon: "mountain", eager: true }),
      h("div", { class: "container" },
        h("nav", { class: "crumbs", "aria-label": translateUi("麵包屑") }, h("a", { href: "#/explore" }, translateUi("探索景點")), icon("chevron-right"), ...(place.continent ? [h("a", { href: `#/explore?continents=${place.continent.id}` }, translateUi(place.continent.label)), icon("chevron-right")] : []), h("a", { href: `#/explore?countries=${encodeURIComponent(d.country)}` }, translateUi(d.country)), icon("chevron-right"), h("span", null, translateUi(d.city))),
        h("h1", null, translateUi(d.name)),
        h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "12px" } }, (d.categories ?? []).map((c) => h("span", { class: "tag" }, labelOf(CATEGORIES, c)))),
        h("div", { class: "detail-actions" },
          h("a", { class: "btn btn-accent", href: planAiHref(d) }, icon("sparkles"), translateUi("請 AI 規劃行程")),
          FavoriteButton({ id: d.id, name: d.name, variant: "btn" }),
          h("button", { class: "btn", type: "button", onClick: () => openTripPicker({ activities: [activityFromDestination(d)], destination: d }) }, icon("calendar-days"), translateUi("加入我的行程")),
          h("button", { class: "btn", type: "button", onClick: share }, icon("share-2"), translateUi("分享")),
          h("button", { class: "btn", type: "button", onClick: () => document.getElementById("sec-map")?.scrollIntoView({ behavior: "smooth" }) }, icon("map"), translateUi("查看地圖")),
          compareBtn,
        ),
      ),
      d.image ? h("p", { class: "hero-credit" }, translateUi("照片 © "), d.image.credit.slice(0, 60), "｜", h("a", { href: d.image.sourceUrl, target: "_blank", rel: "noopener" }, `${d.image.license}（Wikimedia Commons）`)) : null,
    ),
    h("nav", { class: "section-nav", "aria-label": translateUi("段落導覽") }, h("div", { class: "container" }, tabs)),
    h("div", { class: "container detail-layout" },
      h("div", { class: "detail-main" },
        h("section", { class: "detail-section", id: "sec-intro" },
          h("h2", null, icon("book-open"), translateUi("景點介紹")),
          hasUntranslatedCatalogText(d) ? h("p", { class: "small muted" }, translateUi("部分景點資料尚無英文翻譯，已保留原文。")) : null,
          h("p", { style: { fontSize: "1.0625rem" } }, translateUi(d.description)),
          wikiTitle ? h("p", { class: "xs muted" }, h("a", { href: "https://zh.wikipedia.org/wiki/" + encodeURIComponent(wikiTitle), target: "_blank", rel: "noopener" }, translateUi("維基百科原文")), " · ", h("a", { href: "https://creativecommons.org/licenses/by-sa/4.0/", target: "_blank", rel: "noopener" }, "CC BY-SA 4.0")) : null,
          h("p", { class: "xs muted", style: { marginTop: "8px" } }, h("span", { class: "src db" }, translateUi("資料庫")), translateUi(" 以上內容來自旅途小幫手景點資料庫")),
          d.tags?.length ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "16px" } }, d.tags.map((t) => h("a", { class: "chip sm", href: `#/explore?tags=${encodeURIComponent(t)}` }, `#${translateUi(t)}`))) : null,
        ),
        h("section", { class: "detail-section", id: "sec-info" },
          h("h2", null, icon("info"), translateUi("實用資訊")),
          h("div", { class: "facts-grid" },
            fact("sun", translateUi("最佳旅遊季節"), translateUi(d.bestSeason)),
            fact("calendar", translateUi("建議停留時間"), d.days ? daysRange(d.days) : null),
            fact("wallet", translateUi("預算等級"), d.budget ? labelOf(BUDGET_LEVELS, d.budget) : null),
            fact("users", translateUi("適合族群"), d.audiences?.length ? d.audiences.map((a) => labelOf(AUDIENCES, a)).join(listSeparator) : null),
            fact("clock", translateUi("營業時間"), null),
            fact("ticket", translateUi("門票資訊"), null),
            fact("train", translateUi("交通方式"), null),
          ),
          d.months?.length
            ? h("div", { style: { marginTop: "20px" } }, h("h3", { style: { fontSize: "1rem", marginBottom: "8px" } }, translateUi("適合前往的月份")), h("div", { class: "month-strip", role: "list", "aria-label": translateUi("適合月份：@0@ 月", [d.months.join(listSeparator)]) }, Array.from({ length: 12 }, (_, i) => h("span", { role: "listitem", class: d.months.includes(i + 1) ? "on" : "" }, monthLabel(i + 1)))))
            : null,
          d.foods?.length ? h("div", { style: { marginTop: "20px" } }, h("h3", { style: { fontSize: "1rem", marginBottom: "8px" } }, translateUi("必吃美食")), h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, d.foods.map((x) => h("span", { class: "tag neutral" }, icon("utensils"), translateUi(x))))) : null,
          d.tips?.length ? h("div", { style: { marginTop: "20px" } }, h("h3", { style: { fontSize: "1rem", marginBottom: "8px" } }, translateUi("旅遊注意事項")), h("ul", { class: "list-check" }, d.tips.map((t) => h("li", null, icon("check"), h("span", null, translateUi(t)))))) : null,
        ),
        h("section", { class: "detail-section", id: "sec-weather" }, h("h2", null, icon("cloud-sun"), translateUi("當地天氣")), d.location ? h("div", { class: "card card-pad" }, WeatherWidget({ lat: d.location.lat, lng: d.location.lng, days: 7 })) : h("p", { class: "muted" }, translateUi("這個景點沒有座標資料，無法查詢天氣。"))),
        h("section", { class: "detail-section", id: "sec-map" },
          h("h2", null, icon("map"), translateUi("地圖與附近景點")),
          d.location ? [mapEl, h("p", { class: "xs muted", style: { marginTop: "8px" } }, translateUi("座標來源：@0@", [d.location.source]), d.location.sourceUrl ? [" ・ ", h("a", { href: d.location.sourceUrl, target: "_blank", rel: "noopener" }, translateUi("在 OpenStreetMap 查看"))] : null)] : h("p", { class: "muted" }, translateUi("這個景點沒有座標資料。")),
          nearby.length
            ? h("div", { class: "nearby-list", style: { marginTop: "16px" } }, h("h3", { style: { fontSize: "1rem" } }, translateUi("附近的資料庫景點")), nearby.map(({ d: x, km }) => h("a", { class: "mag-item", href: `#/destination/${encodeURIComponent(x.id)}`, style: { gridTemplateColumns: "96px 1fr" } }, h("div", { class: "thumb" }, img({ src: x.image?.url, alt: "", fallbackIcon: "mountain" })), h("div", null, h("h4", null, translateUi(x.name)), h("p", { class: "small muted" }, translateUi("直線距離約 @0@ 公里（非實際交通距離）", [Math.round(km).toLocaleString()]))))))
            : null,
        ),
        h("section", { class: "detail-section", id: "sec-more" },
          h("h2", null, icon("sparkles"), translateUi("相似景點推薦")),
          similar.length ? h("div", { class: "grid-cards", style: { gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" } }, similar.map((x) => DestinationCard(x.d, { reasons: [translateUi("同樣有「@0@」", [x.shared.slice(0, 3).map((s) => labelOf(CATEGORIES, s)).join(listSeparator)])] }))) : h("p", { class: "muted" }, translateUi("資料庫中暫時沒有相似的景點。")),
        ),
      ),
      h("aside", { class: "detail-side" },
        h("div", { class: "card card-pad", style: { display: "grid", gap: "12px" } },
          h("h2", { style: { fontSize: "1.125rem" } }, translateUi("準備出發了嗎？")),
          h("p", { class: "small" }, translateUi("讓 AI 依照 @0@ 的資料，排出每日行程、地圖與預算估算。", [translateUi(d.name)])),
          h("a", { class: "btn btn-accent btn-block", href: planAiHref(d) }, icon("sparkles"), translateUi("請 AI 規劃行程")),
          h("a", { class: "btn btn-block", href: askAiHref(d) }, icon("message-circle"), translateUi("詢問 AI 更多資訊")),
          h("button", { class: "btn btn-block", type: "button", onClick: () => openTripPicker({ activities: [activityFromDestination(d)], destination: d }) }, icon("calendar-days"), translateUi("加入我的行程")),
        ),
        h("div", { class: "card card-pad small" }, h("p", { class: "muted" }, translateUi("資料說明")), h("ul", { class: "list-check", style: { marginTop: "8px" } }, h("li", null, h("span", { class: "src db" }, translateUi("資料庫")), h("span", null, translateUi("景點介紹、季節、預算等級"))), h("li", null, h("span", { class: "src live" }, translateUi("即時資料")), h("span", null, translateUi("天氣（Open-Meteo）"))), h("li", null, h("span", { class: "src ai" }, "AI"), h("span", null, translateUi("行程與費用估算，僅供參考"))))),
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
    document.title = translateUi("旅途小幫手｜AI 智慧旅遊規劃");
  };
}
