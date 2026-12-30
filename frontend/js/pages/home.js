import { translateUi } from "../core/i18n.js";
import { h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { store } from "../core/store.js";
import { CATEGORIES, CONTINENTS, SEASONS, continentOf, regionOf, seasonOfMonth } from "../../../shared/taxonomy.js";
import { DestinationCard } from "../components/destinationCard.js";
import { FavoriteButton } from "../components/favoriteButton.js";
import { cardSkeletons, emptyState, errorState } from "../components/states.js";
import { recommendForUser, seasonalPicks } from "../lib/recommend.js";
import { daysRange } from "../lib/format.js";

/** 洲別卡片的代表照片（取自資料庫中該景點的授權照片） */
const CONTINENT_COVER = { asia: "jp-kyoto", europe: "ch-lucerne", americas: "ca-banff" };

const EXAMPLES = [translateUi("幫我規劃日本北海道五天四夜，預算三萬元"), translateUi("我想找適合情侶的海島旅行"), translateUi("推薦適合十一月賞楓的景點")];
const BUDGET_OPTIONS = [
  { v: "", label: translateUi("不限預算") },
  { v: "10000", label: translateUi("1 萬以下") },
  { v: "30000", label: translateUi("1～3 萬") },
  { v: "50000", label: translateUi("3～5 萬") },
  { v: "80000", label: translateUi("5 萬以上") },
];

export async function render(page) {
  const month = new Date().getMonth() + 1;
  const season = seasonOfMonth(month) ?? SEASONS[0];
  let dests = [];
  let category = "all";
  let heroTimer = null;

  /* ---------------- Hero ---------------- */
  const heroBg = h("div", { class: "hero-bg", "aria-hidden": "true" });
  const heroCredit = h("p", { class: "hero-credit" });
  const nlInput = h("input", { type: "text", placeholder: translateUi("想去哪裡？例如：幫我規劃北海道五天四夜，預算三萬"), "aria-label": translateUi("用一句話描述你的旅行"), maxlength: 300, id: "hero-q" });
  const destInput = h("input", { class: "input", list: "dest-options", placeholder: translateUi("例如 京都"), id: "hero-dest" });
  const destList = h("datalist", { id: "dest-options" });
  const dateInput = h("input", { class: "input", type: "date", id: "hero-date", min: new Date().toISOString().slice(0, 10) });
  const daysSelect = h("select", { class: "select", id: "hero-days" }, h("option", { value: "" }, translateUi("不限")), Array.from({ length: 14 }, (_, i) => h("option", { value: i + 1 }, translateUi("@0@ 天", [i + 1]))));
  const peopleSelect = h("select", { class: "select", id: "hero-people" }, Array.from({ length: 10 }, (_, i) => h("option", { value: i + 1, selected: i === 1 }, translateUi("@0@ 人", [i + 1]))));
  const budgetSelect = h("select", { class: "select", id: "hero-budget" }, BUDGET_OPTIONS.map((b) => h("option", { value: b.v }, b.label)));
  const panel = h(
    "form",
    { class: "search-panel", role: "search", "aria-label": translateUi("規劃旅程"), onSubmit: submit },
    h("div", { class: "search-nl" },
      h("label", { class: "nl-input", for: "hero-q" }, icon("sparkles"), nlInput),
      h("button", { class: "btn btn-accent btn-lg", type: "submit" }, icon("send"), translateUi("開始規劃")),
    ),
    h("button", { class: "btn btn-ghost btn-sm search-toggle", type: "button", "aria-expanded": "false", onClick: (e) => {
      const on = panel.classList.toggle("expanded");
      e.currentTarget.setAttribute("aria-expanded", String(on));
    } }, icon("sliders-horizontal"), translateUi("更多條件")),
    h("div", { class: "search-fields" },
      h("div", { class: "field" }, h("label", { for: "hero-dest" }, translateUi("目的地")), destInput, destList),
      h("div", { class: "field" }, h("label", { for: "hero-date" }, translateUi("出發日期")), dateInput),
      h("div", { class: "field" }, h("label", { for: "hero-days" }, translateUi("天數")), daysSelect),
      h("div", { class: "field" }, h("label", { for: "hero-people" }, translateUi("人數")), peopleSelect),
      h("div", { class: "field" }, h("label", { for: "hero-budget" }, translateUi("預算（每人）")), budgetSelect),
    ),
  );

  function submit(e) {
    e.preventDefault();
    const q = nlInput.value.trim();
    const destName = destInput.value.trim();
    if (!q && !destName) {
      nlInput.focus();
      nlInput.placeholder = translateUi("先告訴我想去哪裡，或填寫目的地～");
      return;
    }
    const match = dests.find((d) => [d.name, d.city, translateUi(d.name), translateUi(d.city)].includes(destName));
    const people = Number(peopleSelect.value);
    const perPerson = Number(budgetSelect.value);
    const params = new URLSearchParams({ auto: "1" });
    params.set("q", q || `幫我規劃${destName}${daysSelect.value ? ` ${daysSelect.value} 天` : ""}的行程`);
    if (match) params.set("dest", match.id);
    if (dateInput.value) params.set("date", dateInput.value);
    if (daysSelect.value) params.set("days", daysSelect.value);
    params.set("people", String(people));
    if (perPerson) params.set("budget", String(perPerson * people));
    navigate(`/planner?${params}`);
  }

  const hero = h(
    "section",
    { class: "hero", "aria-label": translateUi("開始規劃旅程") },
    heroBg,
    h("div", { class: "container hero-content" },
      h("h1", null, translateUi("下一站，你想去哪裡？")),
      h("p", { class: "lead" }, translateUi("探索世界的美好，讓 AI 為你規劃專屬旅程。")),
      panel,
      h("div", { class: "search-extra" }, h("span", { class: "label" }, translateUi("試試這樣問：")), EXAMPLES.map((t) => h("button", { class: "chip sm", type: "button", onClick: () => { nlInput.value = t; nlInput.focus(); } }, t))),
      h("div", { class: "hero-cta" },
        h("button", { class: "btn", type: "button", onClick: randomPick }, icon("shuffle"), translateUi("隨機推薦目的地")),
        h("a", { class: "btn", href: "#/quiz" }, icon("wand-sparkles"), translateUi("不知道去哪裡？讓 AI 推薦")),
      ),
    ),
    heroCredit,
  );

  function randomPick() {
    const pool = category === "all" ? dests : dests.filter((d) => d.categories?.includes(category));
    if (!pool.length) return;
    const d = pool[Math.floor(Math.random() * pool.length)];
    navigate(`/destination/${encodeURIComponent(d.id)}`);
  }

  /* ---------------- Sections ---------------- */
  const catBar = h("div", { class: "category-bar" }, h("div", { class: "container" }, h("div", { class: "chip-row", role: "toolbar", "aria-label": translateUi("旅遊主題分類") })));
  const featuredGrid = h("div", { class: "grid-cards", "aria-live": "polite" }, cardSkeletons(4));
  const continentWrap = h("div", { class: "continent-grid" }, CONTINENTS.map(() => h("div", { class: "skeleton", style: { height: "260px", borderRadius: "24px" } })));
  const seasonalWrap = h("div", null, h("div", { class: "skeleton", style: { height: "440px", borderRadius: "24px" } }));
  const forYouWrap = h("div", { class: "grid-cards" }, cardSkeletons(4));
  const forYouHead = h("p", null, "");
  const recentSection = h("section", { class: "section container", hidden: true });

  mount(
    page,
    hero,
    catBar,
    h("section", { class: "section container", style: { paddingTop: "32px" } },
      h("div", { class: "section-head" }, h("div", null, h("span", { class: "eyebrow" }, icon("compass"), "Destinations"), h("h2", null, translateUi("精選目的地")), h("p", null, translateUi("點選主題分類，快速找到適合你的旅行。"))), h("a", { class: "btn", href: "#/explore" }, translateUi("探索全部景點"), icon("arrow-right"))),
      featuredGrid,
    ),
    h("section", { class: "section container" },
      h("div", { class: "section-head" }, h("div", null, h("span", { class: "eyebrow" }, icon("globe"), "Continents"), h("h2", null, translateUi("依洲別探索")), h("p", null, translateUi("從亞洲、歐洲到美洲，依區域找到下一個目的地。")))),
      continentWrap,
    ),
    h("section", { class: "section container" },
      h("div", { class: "section-head" }, h("div", null, h("span", { class: "eyebrow" }, icon("calendar"), translateUi("@0@・@1@ 月", [translateUi(season.label), month])), h("h2", null, translateUi("現在出發正好：@0@", [translateUi(season.themes)])), h("p", null, translateUi("依景點資料庫的最佳旅遊月份，挑出適合 @0@ 月出發的目的地。", [month])))),
      seasonalWrap,
    ),
    h("section", { class: "section container" },
      h("div", { class: "section-head" }, h("div", null, h("span", { class: "eyebrow" }, icon("sparkles"), "For you"), h("h2", null, translateUi("為你推薦")), forYouHead), h("a", { class: "btn", href: "#/quiz" }, icon("wand-sparkles"), translateUi("更新我的旅遊偏好"))),
      forYouWrap,
    ),
    recentSection,
    h("section", { class: "section container" },
      h("div", { class: "quiz-banner" },
        h("div", null, h("h2", null, translateUi("不知道去哪裡？")), h("p", null, translateUi("回答 5 個小問題，從景點資料庫挑出最適合你的 3 個目的地，並一鍵產生行程。"))),
        h("a", { class: "btn btn-accent btn-lg", href: "#/quiz" }, translateUi("開始測驗"), icon("arrow-right")),
      ),
    ),
  );

  renderCategories();
  load();
  return () => clearInterval(heroTimer);

  async function load() {
    try {
      dests = await api.destinations();
    } catch (err) {
      featuredGrid.replaceChildren(errorState({ message: err.message, onRetry: load }));
      seasonalWrap.replaceChildren();
      forYouWrap.replaceChildren();
      refreshIcons(page);
      return;
    }
    destList.replaceChildren(...dests.map((d) => h("option", { value: translateUi(d.name) })));
    setupHero();
    renderFeatured();
    renderContinents();
    renderSeasonal();
    renderForYou();
    renderRecent();
    refreshIcons(page);
  }

  function renderContinents() {
    mount(
      continentWrap,
      CONTINENTS.map((c) => {
        const inC = dests.filter((d) => continentOf(d.country) === c.id);
        const countries = new Set(inC.map((d) => d.country));
        const cover = dests.find((d) => d.id === CONTINENT_COVER[c.id] && d.image) ?? inC.find((d) => d.image);
        return h("article", { class: "continent-card" },
          img({ src: cover?.image?.url, alt: "", fallbackText: translateUi(c.label), fallbackIcon: c.icon }),
          h("div", { class: "continent-body" },
            h("h3", null, h("a", { href: `#/explore?continents=${c.id}` }, icon(c.icon), translateUi(c.label))),
            h("p", { class: "small" }, translateUi("@0@ 個國家・@1@ 個目的地", [countries.size, inC.length])),
            h("div", { class: "chip-row" }, c.regions.map((rg) => {
              const n = inC.filter((d) => regionOf(d.country) === rg.id).length;
              return n ? h("a", { class: "chip sm glass", href: `#/explore?continents=${c.id}&regions=${rg.id}` }, `${translateUi(rg.label)} ${n}`) : null;
            })),
            cover?.image ? h("p", { class: "continent-credit" }, translateUi("照片：@0@｜© @1@（@2@）", [translateUi(cover.name), cover.image.credit.slice(0, 40), cover.image.license])) : null,
          ),
        );
      }),
    );
  }

  function setupHero() {
    const withImg = dests.filter((d) => d.image);
    if (!withImg.length) return;
    // 優先當季景點
    const ordered = [...seasonalPicks(withImg, month), ...withImg.filter((d) => !d.months?.includes(month))].slice(0, 5);
    const imgs = ordered.map((d, i) => {
      const el = h("img", { src: d.image.url, alt: "", loading: i === 0 ? "eager" : "lazy", decoding: "async", referrerpolicy: "no-referrer" });
      el.addEventListener("error", () => el.remove(), { once: true });
      return el;
    });
    heroBg.replaceChildren(...imgs);
    let idx = 0;
    const show = () => {
      imgs.forEach((el, i) => el.classList.toggle("on", i === idx));
      const d = ordered[idx];
      heroCredit.replaceChildren(translateUi("照片："), h("a", { href: `#/destination/${encodeURIComponent(d.id)}` }, translateUi(d.name)), "｜© ", d.image.credit.slice(0, 60), "，", h("a", { href: d.image.sourceUrl, target: "_blank", rel: "noopener" }, d.image.license || "Wikimedia Commons"));
    };
    requestAnimationFrame(show);
    if (imgs.length > 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      heroTimer = setInterval(() => {
        idx = (idx + 1) % imgs.length;
        show();
      }, 7000);
    }
  }

  function renderCategories() {
    const row = catBar.querySelector(".chip-row");
    const all = [{ id: "all", label: translateUi("全部"), icon: "layout-grid" }, ...CATEGORIES];
    row.replaceChildren(
      ...all.map((c) =>
        h("button", {
          class: "chip cat-chip",
          type: "button",
          "aria-pressed": String(c.id === category),
          onClick: () => {
            category = c.id;
            row.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(all[i].id === category)));
            renderFeatured();
          },
        }, icon(c.icon), translateUi(c.label)),
      ),
    );
  }

  function renderFeatured() {
    if (!dests.length) return;
    // 管理後台設定的「首頁精選」優先，依排序顯示；沒有設定時維持原本的自動挑選
    const featured = dests.filter((d) => d.featured).sort((a, b) => (a.featuredOrder ?? 999) - (b.featuredOrder ?? 999));
    const ordered = [...featured, ...dests.filter((d) => !d.featured)];
    const list = category === "all" ? (featured.length ? featured : dests) : ordered.filter((d) => d.categories?.includes(category));
    const label = CATEGORIES.find((c) => c.id === category)?.label;
    if (!list.length) {
      mount(featuredGrid, h("div", { style: { gridColumn: "1 / -1" } }, emptyState({ iconName: "search", title: translateUi("目前沒有「@0@」主題的景點", [translateUi(label)]), text: translateUi("試試其他分類，或到探索頁用更多條件搜尋。"), action: h("a", { class: "btn", href: "#/explore" }, translateUi("前往探索頁")) })));
      return;
    }
    mount(featuredGrid, list.slice(0, 8).map((d) => DestinationCard(d)));
  }

  function renderSeasonal() {
    const picks = seasonalPicks(dests, month);
    if (!picks.length) {
      mount(seasonalWrap, emptyState({ iconName: "calendar", title: translateUi("資料庫中暫時沒有特別適合 @0@ 月的景點", [month]), text: translateUi("可以到探索頁依月份篩選看看。") }));
      return;
    }
    const [feature, ...rest] = picks;
    mount(
      seasonalWrap,
      h("div", { class: "magazine" },
        h("a", { class: "mag-feature", href: `#/destination/${encodeURIComponent(feature.id)}`, "aria-label": `${translateUi(feature.name)}: ${translateUi(feature.bestSeason)}` },
          img({ src: feature.image?.url, alt: "", fallbackText: translateUi(feature.name), fallbackIcon: "mountain" }),
          h("div", { class: "mag-body" },
            h("span", { class: "tag", style: { justifySelf: "start" } }, translateUi("最佳季節：@0@", [translateUi(feature.bestSeason)])),
            h("h3", null, translateUi(feature.name)),
            h("p", null, translateUi(feature.description)),
            h("span", { class: "small", style: { color: "rgba(255,255,255,.85)" } }, [feature.days ? translateUi("建議 @0@", [daysRange(feature.days)]) : "", feature.image ? translateUi("照片 © @0@（@1@）", [feature.image.credit.slice(0, 40), feature.image.license]) : ""].filter(Boolean).join("｜")),
          ),
        ),
        h("div", { class: "mag-list" },
          rest.slice(0, 4).map((d) =>
            h("a", { class: "mag-item", href: `#/destination/${encodeURIComponent(d.id)}` },
              h("div", { class: "thumb" }, img({ src: d.image?.url, alt: "", fallbackText: translateUi(d.name), fallbackIcon: "mountain" })),
              h("div", null, h("span", { class: "xs muted" }, `${translateUi(d.country)}・${translateUi(d.city)}`), h("h4", null, translateUi(d.name)), h("p", { class: "small" }, translateUi(d.bestSeason))),
            ),
          ),
          rest.length === 0 ? h("p", { class: "muted small" }, translateUi("本月推薦就是它了！")) : null,
        ),
      ),
    );
  }

  function renderForYou() {
    const s = store.get();
    const { hasSignals, items } = recommendForUser(dests, { favorites: s.favorites, recent: s.recent.map((r) => r.id), prefs: s.prefs, month }, 4);
    forYouHead.textContent = hasSignals
      ? translateUi("根據你的收藏、瀏覽紀錄與旅遊偏好推薦，每張卡片都列出推薦原因。")
      : translateUi("還不認識你～先看看當季推薦，收藏或瀏覽幾個景點後，這裡會越來越懂你。");
    const list = items.length ? items : seasonalPicks(dests, month).slice(0, 4).map((d) => ({ dest: d, reasons: [translateUi("適合 @0@ 月出發", [month])] }));
    if (!list.length) {
      mount(forYouWrap, h("div", { style: { gridColumn: "1 / -1" } }, emptyState({ iconName: "sparkles", title: translateUi("還沒有推薦"), text: translateUi("先收藏幾個喜歡的景點，或做個旅遊偏好測驗吧！"), action: h("a", { class: "btn btn-primary", href: "#/quiz" }, translateUi("開始測驗")) })));
      return;
    }
    mount(forYouWrap, list.map((x) => DestinationCard(x.dest, { reasons: x.reasons })));
  }

  function renderRecent() {
    const recent = store.get().recent.map((r) => dests.find((d) => d.id === r.id)).filter(Boolean);
    if (!recent.length) return;
    recentSection.hidden = false;
    mount(
      recentSection,
      h("div", { class: "section-head" }, h("div", null, h("span", { class: "eyebrow" }, icon("history"), "Recently viewed"), h("h2", null, translateUi("最近瀏覽"))), h("button", { class: "btn btn-ghost btn-sm", type: "button", onClick: () => { store.update("recent", []); recentSection.hidden = true; } }, translateUi("清除紀錄"))),
      h("div", { class: "h-scroll" }, recent.map((d) =>
        h("a", { class: "mag-item", href: `#/destination/${encodeURIComponent(d.id)}`, style: { gridTemplateColumns: "96px 1fr" } },
          h("div", { class: "thumb" }, img({ src: d.image?.url, alt: "", fallbackIcon: "mountain" })),
          h("div", { style: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" } }, h("div", null, h("span", { class: "xs muted" }, translateUi(d.country)), h("h4", null, translateUi(d.name))), FavoriteButton({ id: d.id, name: d.name, variant: "icon" })),
        ),
      )),
    );
  }
}
