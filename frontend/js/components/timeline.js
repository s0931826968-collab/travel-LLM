import { englishLabel, translateUi } from "../core/i18n.js";
import { h, icon, mount, refreshIcons } from "../core/dom.js";
import { createActivityPhotos } from "./activityPhoto.js";
import { openModal } from "../core/modal.js";
import { addDays, minutes, money, shortDate } from "../lib/format.js";
import { KIND, activityFromDestination, dayColor, newActivity } from "../lib/trip.js";

/**
 * 每日行程時間軸
 * @param {HTMLElement} container
 * @param {{
 *   getPlan: () => any,
 *   getStartDate: () => string|null,
 *   mutate?: (fn: (plan: any) => void, label: string) => void,
 *   onFocus?: (id: string) => void,
 *   onRegenerateDay?: (day: number) => void,
 *   getDestinations?: () => any[],
 *   getFavorites?: () => string[],
 *   readOnly?: boolean,
 * }} o
 */
export function Timeline(container, o) {
  const readOnly = Boolean(o.readOnly || !o.mutate);
  let sortables = [];
  const thumbnail = createActivityPhotos();

  function render() {
    sortables.forEach((s) => s.destroy());
    sortables = [];
    const plan = o.getPlan();
    if (!plan) return;
    const start = o.getStartDate();
    mount(
      container,
      h(
        "div",
        { class: "day-tabs no-print" },
        h(
          "div",
          { class: "chip-row", role: "toolbar", "aria-label": translateUi("跳到某一天") },
          plan.days.map((d) =>
            h("button", { class: "chip sm", type: "button", onClick: () => scrollToDay(d.day) }, h("span", { class: "dot", style: { display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", background: dayColor(d.day) } }), `Day ${d.day}`),
          ),
          readOnly ? null : h("button", { class: "chip sm", type: "button", onClick: addDay }, icon("plus"), translateUi("新增一天")),
        ),
      ),
      plan.summary || plan.tips?.length
        ? h(
            "div",
            { class: "card card-pad plan-tips", style: { marginBottom: "24px" } },
            h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginBottom: "8px" } }, h("span", { class: "src ai" }, icon("sparkles"), translateUi("AI 建議")), h("span", { class: "xs muted" }, translateUi("費用與交通時間皆為 AI 估算，僅供參考"))),
            plan.summary ? h("p", { class: "small" }, plan.summary) : null,
            plan.tips?.length ? h("ul", { class: "list-check small", style: { marginTop: "8px" } }, plan.tips.map((t) => h("li", null, icon("info"), h("span", null, t)))) : null,
          )
        : null,
      plan.days.map((d, idx) => dayBlock(d, start ? addDays(start, idx) : null)),
    );
    if (!readOnly && window.Sortable) {
      container.querySelectorAll(".act-list").forEach((ul) => {
        sortables.push(
          new window.Sortable(ul, {
            group: "itinerary",
            handle: ".handle",
            animation: 180,
            ghostClass: "act-ghost",
            chosenClass: "act-chosen",
            onEnd: (evt) => {
              const fromDay = Number(evt.from.dataset.day);
              const toDay = Number(evt.to.dataset.day);
              if (fromDay === toDay && evt.oldIndex === evt.newIndex) return;
              o.mutate((p) => {
                const [moved] = p.days[fromDay - 1].activities.splice(evt.oldIndex, 1);
                p.days[toDay - 1].activities.splice(evt.newIndex, 0, moved);
              }, fromDay === toDay ? translateUi("調整順序") : translateUi("移到 Day @0@", [toDay]));
            },
          }),
        );
      });
    }
  }

  function dayBlock(d, date) {
    const color = dayColor(d.day);
    return h(
      "section",
      { class: "day-block", id: `day-${d.day}`, "aria-label": `Day ${d.day}` },
      h(
        "div",
        { class: "day-head" },
        h("span", { class: "day-badge", style: { background: color } }, `Day ${d.day}`),
        h("h3", null, d.title || translateUi("未命名的一天"), date ? h("span", { class: "date" }, `　${shortDate(date)}`) : null),
        readOnly
          ? null
          : h(
              "div",
              { class: "day-actions" },
              h("button", { class: "icon-btn sm", type: "button", title: translateUi("新增地點"), "aria-label": translateUi("在 Day @0@ 新增地點", [d.day]), onClick: () => openAdd(d.day) }, icon("plus")),
              o.onRegenerateDay ? h("button", { class: "icon-btn sm", type: "button", title: translateUi("請 AI 重新規劃這天"), "aria-label": translateUi("請 AI 重新規劃 Day @0@", [d.day]), onClick: () => o.onRegenerateDay(d.day) }, icon("sparkles")) : null,
              h("button", { class: "icon-btn sm", type: "button", title: translateUi("編輯當天主題"), "aria-label": translateUi("編輯 Day @0@ 主題", [d.day]), onClick: () => editDay(d.day) }, icon("pencil")),
              h("button", { class: "icon-btn sm", type: "button", title: translateUi("刪除這一天"), "aria-label": translateUi("刪除 Day @0@", [d.day]), onClick: () => removeDay(d.day) }, icon("trash-2")),
            ),
      ),
      h("ul", { class: "act-list", dataset: { day: d.day } }, d.activities.map((a, i) => activityItem(a, d, i === d.activities.length - 1))),
    );
  }

  function activityItem(a, d, isLast) {
    const kind = KIND[a.kind] ?? KIND.other;
    const geo =
      a.latitude != null
        ? h("button", { class: "icon-btn sm", type: "button", title: translateUi("在地圖上查看"), "aria-label": translateUi("在地圖上查看 @0@", [a.name]), onClick: () => o.onFocus?.(a.id) }, icon("locate-fixed"))
        : readOnly ? null
        : h("span", { class: "xs muted", title: a.geoSource === "not_found" ? translateUi("地圖服務找不到這個地點") : translateUi("正在或尚未定位") }, icon("map-pin"), a.geoSource === "not_found" ? translateUi(" 無法定位") : translateUi(" 定位中"));
    return h(
      "li",
      { dataset: { id: a.id } },
      h(
        "article",
        { class: "act", id: `act-${a.id}`, tabindex: "-1" },
        readOnly ? h("span") : h("button", { class: "handle", type: "button", "aria-label": translateUi("拖曳調整 @0@ 的順序", [a.name]), title: translateUi("拖曳調整順序（也可在編輯中移動）") }, icon("grip-vertical")),
        thumbnail(a, kind.icon, o.getDestinations?.() ?? []),
        h(
          "div",
          { style: { minWidth: 0 } },
          h("div", { class: "top" }, a.time ? h("span", { class: "time" }, a.time) : null, h("h4", null, a.name), h("span", { class: "tag neutral" }, translateUi(kind.label)), a.placeId ? h("span", { class: "src db" }, translateUi("資料庫")) : null),
          a.description ? h("p", { class: "desc" }, a.description) : null,
          h(
            "div",
            { class: "meta" },
            a.durationMinutes ? h("span", null, icon("clock"), translateUi("建議停留 @0@", [minutes(a.durationMinutes)])) : null,
            a.estimatedCost != null ? h("span", null, icon("wallet"), a.estimatedCost === 0 ? translateUi("免費") : translateUi("每人約 @0@", [money(a.estimatedCost)]), h("span", { class: "src ai" }, translateUi("AI 估算"))) : null,
          ),
          a.note ? h("p", { class: "note" }, a.note) : null,
          h(
            "div",
            { class: "tools" },
            geo,
            a.placeId ? h("a", { class: "icon-btn sm", href: `#/destination/${encodeURIComponent(a.placeId)}`, title: translateUi("景點詳情"), "aria-label": translateUi("@0@ 景點詳情", [a.name]) }, icon("info")) : null,
            readOnly ? null : h("button", { class: "icon-btn sm", type: "button", title: translateUi("編輯"), "aria-label": translateUi("編輯 @0@", [a.name]), onClick: () => openEdit(a.id) }, icon("pencil")),
            readOnly ? null : h("button", { class: "icon-btn sm", type: "button", title: translateUi("刪除"), "aria-label": translateUi("刪除 @0@", [a.name]), onClick: () => o.mutate((p) => removeActivity(p, a.id), translateUi("刪除「@0@」", [a.name])) }, icon("trash-2")),
          ),
        ),
      ),
      !isLast
        ? h(
            "div",
            { class: "transport" },
            icon("navigation"),
            a.transport || a.transportMinutes != null
              ? h("span", null, `${a.transport ?? translateUi("移動")}${a.transportMinutes != null ? translateUi(" 約 @0@", [minutes(a.transportMinutes)]) : ""}`, " ", h("span", { class: "src ai" }, translateUi("AI 估算")))
              : h("span", null, translateUi("交通方式未提供")),
          )
        : null,
    );
  }

  function findActivity(p, id) {
    for (const d of p.days) {
      const i = d.activities.findIndex((a) => a.id === id);
      if (i >= 0) return { day: d, index: i, activity: d.activities[i] };
    }
    return null;
  }
  function removeActivity(p, id) {
    const f = findActivity(p, id);
    if (f) f.day.activities.splice(f.index, 1);
  }

  function activityFields(a, plan, currentDay) {
    const f = {
      time: h("input", { class: "input", type: "time", value: a.time ?? "", id: "af-time" }),
      name: h("input", { class: "input", value: a.name, maxlength: 80, required: true, id: "af-name" }),
      kind: h("select", { class: "select", id: "af-kind" }, Object.entries(KIND).map(([k, v]) => h("option", { value: k, selected: a.kind === k }, translateUi(v.label)))),
      description: h("textarea", { class: "textarea", rows: 2, maxlength: 400, id: "af-desc" }, a.description ?? ""),
      duration: h("input", { class: "input", type: "number", min: 0, max: 1440, step: 15, value: a.durationMinutes ?? "", id: "af-dur", placeholder: translateUi("例如 60") }),
      cost: h("input", { class: "input", type: "number", min: 0, step: 50, value: a.estimatedCost ?? "", id: "af-cost", placeholder: translateUi("未知可留空") }),
      transport: h("input", { class: "input", value: a.transport ?? "", maxlength: 40, id: "af-tr", placeholder: translateUi("例如 地鐵") }),
      transportMinutes: h("input", { class: "input", type: "number", min: 0, max: 1440, value: a.transportMinutes ?? "", id: "af-trm" }),
      note: h("textarea", { class: "textarea", rows: 2, maxlength: 500, id: "af-note", placeholder: translateUi("例如：要先預約、記得帶現金") }, a.note ?? ""),
      day: h("select", { class: "select", id: "af-day" }, plan.days.map((d) => h("option", { value: d.day, selected: d.day === currentDay }, `Day ${d.day}`))),
    };
    const row = (...els) => h("div", { style: { display: "grid", gridTemplateColumns: `repeat(${els.length}, minmax(0,1fr))`, gap: "12px" } }, els);
    const field = (label, el) => h("div", { class: "field" }, h("label", { for: el.id }, label), el);
    const body = [
      row(field(translateUi("名稱"), f.name), field(translateUi("類型"), f.kind)),
      row(field(translateUi("抵達時間"), f.time), field(translateUi("停留（分鐘）"), f.duration), field(translateUi("所在天數"), f.day)),
      field(translateUi("簡介"), f.description),
      row(field(translateUi("每人費用（TWD）"), f.cost), field(translateUi("到下一站的交通"), f.transport), field(translateUi("交通分鐘"), f.transportMinutes)),
      field(translateUi("備註"), f.note),
    ];
    const read = () => {
      const num = (el) => (el.value === "" ? null : Math.max(0, Math.round(Number(el.value))));
      return {
        time: f.time.value || null,
        name: f.name.value.trim(),
        kind: f.kind.value,
        description: f.description.value.trim(),
        dish: f.name.value.trim() === a.name ? a.dish ?? null : null, // 換了店名就重新判斷
        durationMinutes: num(f.duration),
        estimatedCost: num(f.cost),
        transport: f.transport.value.trim() || null,
        transportMinutes: num(f.transportMinutes),
        note: f.note.value.trim(),
        day: Number(f.day.value),
      };
    };
    return { body, read, focus: () => f.name.focus() };
  }

  function openEdit(id) {
    const plan = o.getPlan();
    const found = findActivity(plan, id);
    if (!found) return;
    const { body, read } = activityFields(found.activity, plan, found.day.day);
    openModal({
      title: translateUi("編輯「@0@」", [found.activity.name]),
      body,
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, translateUi("取消")),
        h("button", {
          class: "btn btn-primary",
          type: "button",
          onClick: () => {
            const v = read();
            if (!v.name) return;
            o.mutate((p) => {
              const f = findActivity(p, id);
              if (!f) return;
              const { day, ...fields } = v;
              const nameChanged = fields.name !== f.activity.name;
              Object.assign(f.activity, fields);
              if (nameChanged && !f.activity.placeId) {
                // 改名後重新定位
                Object.assign(f.activity, { latitude: null, longitude: null, geoSource: null });
              }
              if (day !== f.day.day) {
                f.day.activities.splice(f.index, 1);
                p.days[day - 1].activities.push(f.activity);
              }
            }, translateUi("更新「@0@」", [v.name]));
            close();
          },
        }, translateUi("儲存")),
      ],
    });
  }

  function openAdd(dayNum) {
    const plan = o.getPlan();
    const dests = o.getDestinations?.() ?? [];
    const favs = new Set(o.getFavorites?.() ?? []);
    const sorted = [...dests].sort((a, b) => Number(favs.has(b.id)) - Number(favs.has(a.id)));
    let tab = "custom";
    const { body: customBody, read } = activityFields(newActivity({ name: "" }), plan, dayNum);
    const destSearch = h("input", { class: "input", type: "search", placeholder: translateUi("搜尋資料庫景點…"), "aria-label": translateUi("搜尋資料庫景點") });
    const destList = h("div", { style: { display: "grid", gap: "6px", maxHeight: "40vh", overflow: "auto" } });
    const renderDests = () => {
      const q = destSearch.value.trim().toLowerCase();
      const items = sorted.filter((d) => !q || [d.name, d.city, d.country, ...(d.tags ?? [])].flatMap((v) => [v, englishLabel(v)]).join(" ").toLowerCase().includes(q));
      destList.replaceChildren(
        ...(items.length
          ? items.map((d) =>
              h("label", { class: "checkbox", style: { padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: "10px" } }, h("input", { type: "checkbox", value: d.id }), h("span", null, d.name, h("span", { class: "xs muted" }, `　${d.country}・${d.city}`)), favs.has(d.id) ? h("span", { class: "count" }, translateUi("已收藏")) : null),
            )
          : [h("p", { class: "muted small" }, translateUi("找不到符合的景點"))]),
      );
    };
    destSearch.addEventListener("input", renderDests);
    renderDests();
    const panels = {
      custom: h("div", { style: { display: "grid", gap: "16px" } }, customBody, h("p", { class: "xs muted" }, translateUi("可新增景點、餐廳或住宿。儲存後會自動用 OpenStreetMap 嘗試在地圖上定位。"))),
      db: h("div", { style: { display: "grid", gap: "12px" }, hidden: true }, destSearch, destList),
    };
    const tabBtn = (id, label) =>
      h("button", { class: "tab", type: "button", role: "tab", "aria-selected": String(tab === id), onClick: (e) => {
        tab = id;
        e.currentTarget.parentElement.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", "false"));
        e.currentTarget.setAttribute("aria-selected", "true");
        panels.custom.hidden = id !== "custom";
        panels.db.hidden = id !== "db";
      } }, label);
    openModal({
      title: translateUi("在 Day @0@ 新增地點", [dayNum]),
      body: [h("div", { class: "tabs", role: "tablist" }, tabBtn("custom", translateUi("自訂地點／住宿／餐廳")), tabBtn("db", translateUi("從景點資料庫加入"))), panels.custom, panels.db],
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, translateUi("取消")),
        h("button", {
          class: "btn btn-primary",
          type: "button",
          onClick: () => {
            if (tab === "custom") {
              const v = read();
              if (!v.name) return;
              const { day, ...fields } = v;
              o.mutate((p) => p.days[day - 1].activities.push(newActivity(fields)), translateUi("新增「@0@」", [v.name]));
            } else {
              const ids = [...destList.querySelectorAll("input:checked")].map((i) => i.value);
              if (!ids.length) return;
              const picked = ids.map((id) => dests.find((d) => d.id === id)).filter(Boolean);
              o.mutate((p) => p.days[dayNum - 1].activities.push(...picked.map(activityFromDestination)), translateUi("新增 @0@ 個景點", [picked.length]));
            }
            close();
          },
        }, translateUi("新增")),
      ],
    });
  }

  function editDay(dayNum) {
    const plan = o.getPlan();
    const input = h("input", { class: "input", value: plan.days[dayNum - 1].title ?? "", maxlength: 60, id: "day-title" });
    openModal({
      title: translateUi("Day @0@ 主題", [dayNum]),
      body: h("div", { class: "field" }, h("label", { for: "day-title" }, translateUi("當天主題")), input),
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, translateUi("取消")),
        h("button", { class: "btn btn-primary", type: "button", onClick: () => { o.mutate((p) => (p.days[dayNum - 1].title = input.value.trim()), translateUi("更新主題")); close(); } }, translateUi("儲存")),
      ],
    });
  }

  function addDay() {
    o.mutate((p) => {
      p.days.push({ day: p.days.length + 1, title: "", activities: [] });
      p.duration = p.days.length;
    }, translateUi("新增一天"));
  }

  function removeDay(dayNum) {
    o.mutate((p) => {
      if (p.days.length <= 1) {
        p.days[0].activities = [];
        return;
      }
      p.days.splice(dayNum - 1, 1);
      p.days.forEach((d, i) => (d.day = i + 1));
      p.duration = p.days.length;
    }, translateUi("刪除 Day @0@", [dayNum]));
  }

  function scrollToDay(n) {
    container.querySelector(`#day-${n}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function highlight(id) {
    container.querySelectorAll(".act.highlight").forEach((el) => el.classList.remove("highlight"));
    const el = container.querySelector(`#act-${CSS.escape(id)}`);
    if (!el) return;
    el.classList.add("highlight");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.focus({ preventScroll: true });
  }

  return { render, highlight, scrollToDay, refreshIcons: () => refreshIcons(container) };
}
