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
          { class: "chip-row", role: "toolbar", "aria-label": "跳到某一天" },
          plan.days.map((d) =>
            h("button", { class: "chip sm", type: "button", onClick: () => scrollToDay(d.day) }, h("span", { class: "dot", style: { display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", background: dayColor(d.day) } }), `Day ${d.day}`),
          ),
          readOnly ? null : h("button", { class: "chip sm", type: "button", onClick: addDay }, icon("plus"), "新增一天"),
        ),
      ),
      plan.summary || plan.tips?.length
        ? h(
            "div",
            { class: "card card-pad plan-tips", style: { marginBottom: "24px" } },
            h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginBottom: "8px" } }, h("span", { class: "src ai" }, icon("sparkles"), "AI 建議"), h("span", { class: "xs muted" }, "費用與交通時間皆為 AI 估算，僅供參考")),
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
              }, fromDay === toDay ? "調整順序" : `移到 Day ${toDay}`);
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
        h("h3", null, d.title || "未命名的一天", date ? h("span", { class: "date" }, `　${shortDate(date)}`) : null),
        readOnly
          ? null
          : h(
              "div",
              { class: "day-actions" },
              h("button", { class: "icon-btn sm", type: "button", title: "新增地點", "aria-label": `在 Day ${d.day} 新增地點`, onClick: () => openAdd(d.day) }, icon("plus")),
              o.onRegenerateDay ? h("button", { class: "icon-btn sm", type: "button", title: "請 AI 重新規劃這天", "aria-label": `請 AI 重新規劃 Day ${d.day}`, onClick: () => o.onRegenerateDay(d.day) }, icon("sparkles")) : null,
              h("button", { class: "icon-btn sm", type: "button", title: "編輯當天主題", "aria-label": `編輯 Day ${d.day} 主題`, onClick: () => editDay(d.day) }, icon("pencil")),
              h("button", { class: "icon-btn sm", type: "button", title: "刪除這一天", "aria-label": `刪除 Day ${d.day}`, onClick: () => removeDay(d.day) }, icon("trash-2")),
            ),
      ),
      h("ul", { class: "act-list", dataset: { day: d.day } }, d.activities.map((a, i) => activityItem(a, d, i === d.activities.length - 1))),
    );
  }

  function activityItem(a, d, isLast) {
    const kind = KIND[a.kind] ?? KIND.other;
    const geo =
      a.latitude != null
        ? h("button", { class: "icon-btn sm", type: "button", title: "在地圖上查看", "aria-label": `在地圖上查看 ${a.name}`, onClick: () => o.onFocus?.(a.id) }, icon("locate-fixed"))
        : readOnly ? null
        : h("span", { class: "xs muted", title: a.geoSource === "not_found" ? "地圖服務找不到這個地點" : "正在或尚未定位" }, icon("map-pin"), a.geoSource === "not_found" ? " 無法定位" : " 定位中");
    return h(
      "li",
      { dataset: { id: a.id } },
      h(
        "article",
        { class: "act", id: `act-${a.id}`, tabindex: "-1" },
        readOnly ? h("span") : h("button", { class: "handle", type: "button", "aria-label": `拖曳調整 ${a.name} 的順序`, title: "拖曳調整順序（也可在編輯中移動）" }, icon("grip-vertical")),
        thumbnail(a, kind.icon, o.getDestinations?.() ?? []),
        h(
          "div",
          { style: { minWidth: 0 } },
          h("div", { class: "top" }, a.time ? h("span", { class: "time" }, a.time) : null, h("h4", null, a.name), h("span", { class: "tag neutral" }, kind.label), a.placeId ? h("span", { class: "src db" }, "資料庫") : null),
          a.description ? h("p", { class: "desc" }, a.description) : null,
          h(
            "div",
            { class: "meta" },
            a.durationMinutes ? h("span", null, icon("clock"), `建議停留 ${minutes(a.durationMinutes)}`) : null,
            a.estimatedCost != null ? h("span", null, icon("wallet"), a.estimatedCost === 0 ? "免費" : `每人約 ${money(a.estimatedCost)}`, h("span", { class: "src ai" }, "AI 估算")) : null,
          ),
          a.note ? h("p", { class: "note" }, a.note) : null,
          h(
            "div",
            { class: "tools" },
            geo,
            a.placeId ? h("a", { class: "icon-btn sm", href: `#/destination/${encodeURIComponent(a.placeId)}`, title: "景點詳情", "aria-label": `${a.name} 景點詳情` }, icon("info")) : null,
            readOnly ? null : h("button", { class: "icon-btn sm", type: "button", title: "編輯", "aria-label": `編輯 ${a.name}`, onClick: () => openEdit(a.id) }, icon("pencil")),
            readOnly ? null : h("button", { class: "icon-btn sm", type: "button", title: "刪除", "aria-label": `刪除 ${a.name}`, onClick: () => o.mutate((p) => removeActivity(p, a.id), `刪除「${a.name}」`) }, icon("trash-2")),
          ),
        ),
      ),
      !isLast
        ? h(
            "div",
            { class: "transport" },
            icon("navigation"),
            a.transport || a.transportMinutes != null
              ? h("span", null, `${a.transport ?? "移動"}${a.transportMinutes != null ? ` 約 ${minutes(a.transportMinutes)}` : ""}`, " ", h("span", { class: "src ai" }, "AI 估算"))
              : h("span", null, "交通方式未提供"),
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
      kind: h("select", { class: "select", id: "af-kind" }, Object.entries(KIND).map(([k, v]) => h("option", { value: k, selected: a.kind === k }, v.label))),
      description: h("textarea", { class: "textarea", rows: 2, maxlength: 400, id: "af-desc" }, a.description ?? ""),
      duration: h("input", { class: "input", type: "number", min: 0, max: 1440, step: 15, value: a.durationMinutes ?? "", id: "af-dur", placeholder: "例如 60" }),
      cost: h("input", { class: "input", type: "number", min: 0, step: 50, value: a.estimatedCost ?? "", id: "af-cost", placeholder: "未知可留空" }),
      transport: h("input", { class: "input", value: a.transport ?? "", maxlength: 40, id: "af-tr", placeholder: "例如 地鐵" }),
      transportMinutes: h("input", { class: "input", type: "number", min: 0, max: 1440, value: a.transportMinutes ?? "", id: "af-trm" }),
      note: h("textarea", { class: "textarea", rows: 2, maxlength: 500, id: "af-note", placeholder: "例如：要先預約、記得帶現金" }, a.note ?? ""),
      day: h("select", { class: "select", id: "af-day" }, plan.days.map((d) => h("option", { value: d.day, selected: d.day === currentDay }, `Day ${d.day}`))),
    };
    const row = (...els) => h("div", { style: { display: "grid", gridTemplateColumns: `repeat(${els.length}, minmax(0,1fr))`, gap: "12px" } }, els);
    const field = (label, el) => h("div", { class: "field" }, h("label", { for: el.id }, label), el);
    const body = [
      row(field("名稱", f.name), field("類型", f.kind)),
      row(field("抵達時間", f.time), field("停留（分鐘）", f.duration), field("所在天數", f.day)),
      field("簡介", f.description),
      row(field("每人費用（TWD）", f.cost), field("到下一站的交通", f.transport), field("交通分鐘", f.transportMinutes)),
      field("備註", f.note),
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
      title: `編輯「${found.activity.name}」`,
      body,
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, "取消"),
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
            }, `更新「${v.name}」`);
            close();
          },
        }, "儲存"),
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
    const destSearch = h("input", { class: "input", type: "search", placeholder: "搜尋資料庫景點…", "aria-label": "搜尋資料庫景點" });
    const destList = h("div", { style: { display: "grid", gap: "6px", maxHeight: "40vh", overflow: "auto" } });
    const renderDests = () => {
      const q = destSearch.value.trim().toLowerCase();
      const items = sorted.filter((d) => !q || `${d.name}${d.city}${d.country}${(d.tags ?? []).join("")}`.toLowerCase().includes(q));
      destList.replaceChildren(
        ...(items.length
          ? items.map((d) =>
              h("label", { class: "checkbox", style: { padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: "10px" } }, h("input", { type: "checkbox", value: d.id }), h("span", null, d.name, h("span", { class: "xs muted" }, `　${d.country}・${d.city}`)), favs.has(d.id) ? h("span", { class: "count" }, "已收藏") : null),
            )
          : [h("p", { class: "muted small" }, "找不到符合的景點")]),
      );
    };
    destSearch.addEventListener("input", renderDests);
    renderDests();
    const panels = {
      custom: h("div", { style: { display: "grid", gap: "16px" } }, customBody, h("p", { class: "xs muted" }, "可新增景點、餐廳或住宿。儲存後會自動用 OpenStreetMap 嘗試在地圖上定位。")),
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
      title: `在 Day ${dayNum} 新增地點`,
      body: [h("div", { class: "tabs", role: "tablist" }, tabBtn("custom", "自訂地點／住宿／餐廳"), tabBtn("db", "從景點資料庫加入")), panels.custom, panels.db],
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, "取消"),
        h("button", {
          class: "btn btn-primary",
          type: "button",
          onClick: () => {
            if (tab === "custom") {
              const v = read();
              if (!v.name) return;
              const { day, ...fields } = v;
              o.mutate((p) => p.days[day - 1].activities.push(newActivity(fields)), `新增「${v.name}」`);
            } else {
              const ids = [...destList.querySelectorAll("input:checked")].map((i) => i.value);
              if (!ids.length) return;
              const picked = ids.map((id) => dests.find((d) => d.id === id)).filter(Boolean);
              o.mutate((p) => p.days[dayNum - 1].activities.push(...picked.map(activityFromDestination)), `新增 ${picked.length} 個景點`);
            }
            close();
          },
        }, "新增"),
      ],
    });
  }

  function editDay(dayNum) {
    const plan = o.getPlan();
    const input = h("input", { class: "input", value: plan.days[dayNum - 1].title ?? "", maxlength: 60, id: "day-title" });
    openModal({
      title: `Day ${dayNum} 主題`,
      body: h("div", { class: "field" }, h("label", { for: "day-title" }, "當天主題"), input),
      footer: (close) => [
        h("button", { class: "btn", type: "button", onClick: close }, "取消"),
        h("button", { class: "btn btn-primary", type: "button", onClick: () => { o.mutate((p) => (p.days[dayNum - 1].title = input.value.trim()), "更新主題"); close(); } }, "儲存"),
      ],
    });
  }

  function addDay() {
    o.mutate((p) => {
      p.days.push({ day: p.days.length + 1, title: "", activities: [] });
      p.duration = p.days.length;
    }, "新增一天");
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
    }, `刪除 Day ${dayNum}`);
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
