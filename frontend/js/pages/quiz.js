import { h, icon, img, mount } from "../core/dom.js";
import { api } from "../core/api.js";
import { navigate } from "../core/router.js";
import { store } from "../core/store.js";
import { BUDGET_LEVELS, labelOf } from "../../../shared/taxonomy.js";
import { FavoriteButton } from "../components/favoriteButton.js";
import { emptyState, errorState } from "../components/states.js";
import { QUIZ, quizRecommend } from "../lib/recommend.js";
import { daysRange } from "../lib/format.js";

const STEPS = [
  { key: "styles", title: "你想要什麼樣的旅行？", hint: "可以複選", multi: true, options: QUIZ.styles },
  { key: "budget", title: "每人旅遊預算大約多少？", hint: "新台幣，含機票", options: QUIZ.budgets },
  { key: "days", title: "預計玩幾天？", options: QUIZ.days },
  { key: "companion", title: "和誰一起旅行？", options: QUIZ.companions },
  { key: "month", title: "預計幾月出發？", options: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, label: `${i + 1} 月`, icon: "calendar" })) },
];

export async function render(page) {
  const saved = store.get().prefs;
  const answers = saved ? { ...saved } : { styles: [], month: new Date().getMonth() + 1 };
  let step = 0;
  const wrap = h("div", { class: "quiz" });
  mount(page, h("div", { class: "container" }, h("header", { class: "page-head", style: { textAlign: "center" } }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, "不知道去哪裡？"), h("p", null, "回答 5 個問題，從景點資料庫挑出最適合你的目的地。")), wrap));
  let dests = [];
  try {
    dests = await api.destinations();
  } catch (err) {
    mount(wrap, errorState({ message: err.message, onRetry: () => render(page) }));
    return;
  }
  draw();

  function answered(s) {
    const v = answers[s.key];
    return s.multi ? Array.isArray(v) && v.length > 0 : v != null && v !== "";
  }

  function draw() {
    if (step >= STEPS.length) return drawResults();
    const s = STEPS[step];
    const isOn = (o) => (s.multi ? (answers[s.key] ?? []).includes(o.id) : answers[s.key] === o.id);
    mount(
      wrap,
      h("ol", { class: "stepper", "aria-label": `第 ${step + 1} 步，共 ${STEPS.length} 步` }, STEPS.map((_, i) => h("li", { class: i <= step ? "done" : "" }))),
      h("p", { class: "small muted" }, `第 ${step + 1} / ${STEPS.length} 題`),
      h("h2", { tabindex: "-1", id: "quiz-q" }, s.title),
      s.hint ? h("p", { class: "muted small", style: { marginTop: "6px" } }, s.hint) : null,
      h("div", { class: "quiz-options", role: s.multi ? "group" : "radiogroup", "aria-labelledby": "quiz-q" },
        s.options.map((o) =>
          h("button", {
            class: "quiz-option",
            type: "button",
            role: s.multi ? undefined : "radio",
            "aria-pressed": s.multi ? String(isOn(o)) : undefined,
            "aria-checked": s.multi ? undefined : String(isOn(o)),
            onClick: () => {
              if (s.multi) {
                const set = new Set(answers[s.key] ?? []);
                set.has(o.id) ? set.delete(o.id) : set.add(o.id);
                answers[s.key] = [...set];
                draw();
              } else {
                answers[s.key] = o.id;
                step++;
                draw();
              }
            },
          }, o.icon ? icon(o.icon) : null, o.label),
        ),
      ),
      h("div", { class: "quiz-nav" },
        h("button", { class: "btn", type: "button", disabled: step === 0, onClick: () => { step--; draw(); } }, icon("arrow-left"), "上一步"),
        h("button", { class: "btn btn-primary", type: "button", disabled: !answered(s), onClick: () => { step++; draw(); } }, step === STEPS.length - 1 ? "看結果" : "下一步", icon("arrow-right")),
      ),
    );
    wrap.querySelector("#quiz-q")?.focus();
  }

  function drawResults() {
    store.update("prefs", { ...answers });
    const results = quizRecommend(dests, answers, 3);
    const budget = QUIZ.budgets.find((b) => b.id === answers.budget);
    const days = QUIZ.days.find((d) => d.id === answers.days);
    const comp = QUIZ.companions.find((c) => c.id === answers.companion);
    mount(
      wrap,
      h("ol", { class: "stepper" }, STEPS.map(() => h("li", { class: "done" }))),
      h("h2", { tabindex: "-1", id: "quiz-result" }, "最適合你的目的地"),
      h("p", { class: "muted", style: { margin: "6px 0 24px" } }, "依照你的回答，從景點資料庫計算符合程度。你的偏好已儲存，首頁的「為你推薦」也會參考。"),
      results.length
        ? h("div", { class: "grid-cards", style: { gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" } },
            results.map(({ dest: d, matches, reasons }, i) => {
              const q = `幫我規劃${d.name} ${days?.value ?? d.days?.min ?? 3} 天的行程，${comp ? comp.label : ""}出遊${budget ? `，每人預算約 ${budget.label}` : ""}`;
              const href = `/planner?${new URLSearchParams({ q, dest: d.id, days: String(days?.value ?? d.days?.min ?? 3), people: String(comp?.travelers ?? 2), ...(budget ? { budget: String(budget.value * (comp?.travelers ?? 2)) } : {}), auto: "1" })}`;
              return h("article", { class: "dest-card" },
                h("div", { class: "media" }, img({ src: d.image?.url, alt: `${d.name} 的照片`, fallbackText: d.name }), h("div", { class: "media-top" }, h("span", { class: "tag", style: { background: "var(--color-accent-strong)", color: "#fff" } }, `第 ${i + 1} 名`), FavoriteButton({ id: d.id, name: d.name }))),
                h("div", { class: "body" },
                  h("div", { class: "loc" }, icon("map-pin"), `${d.country}・${d.city}`),
                  h("h3", null, h("a", { href: `#/destination/${encodeURIComponent(d.id)}` }, d.name)),
                  h("div", { class: "match-list" }, matches.map((m) => h("span", { class: "tag" }, icon("check"), m))),
                  h("div", { class: "reco-reason" }, h("ul", null, reasons.slice(0, 3).map((r) => h("li", null, icon("sparkle"), r)))),
                  h("div", { class: "facts" }, d.days ? h("span", null, icon("calendar"), `建議 ${daysRange(d.days)}`) : null, d.budget ? h("span", null, icon("wallet"), `預算等級：${labelOf(BUDGET_LEVELS, d.budget)}`) : null),
                  h("div", { class: "actions", style: { gridTemplateColumns: "1fr" } }, h("button", { class: "btn btn-accent btn-sm", type: "button", onClick: () => navigate(href) }, icon("sparkles"), "一鍵產生行程")),
                ),
              );
            }),
          )
        : emptyState({ iconName: "search", title: "資料庫中沒有符合的目的地", text: "試著放寬條件，例如選多一點旅行類型或調高預算。" }),
      h("div", { class: "quiz-nav" }, h("button", { class: "btn", type: "button", onClick: () => { step = 0; draw(); } }, icon("refresh-cw"), "重新測驗"), h("a", { class: "btn", href: "#/explore" }, "瀏覽全部景點", icon("arrow-right"))),
    );
    wrap.querySelector("#quiz-result")?.focus();
  }
}
