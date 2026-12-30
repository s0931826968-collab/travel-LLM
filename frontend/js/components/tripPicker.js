import { translateUi } from "../core/i18n.js";
import { h } from "../core/dom.js";
import { openModal } from "../core/modal.js";
import { newTrip, store } from "../core/store.js";
import { toast } from "../core/toast.js";
import { navigate } from "../core/router.js";
import { displayTripTitle } from "../lib/tripTitle.js";
import { emptyPlan } from "../lib/trip.js";

/**
 * 「加入行程」對話框：選擇既有行程與天數，或建立新行程
 * @param {{activities: any[], title?: string, destination?: any}} o
 */
export function openTripPicker({ activities, title = translateUi("加入行程"), destination = null }) {
  const trips = store.get().trips;
  const NEW = "__new__";
  const tripSelect = h(
    "select",
    { class: "select", id: "tp-trip" },
    h("option", { value: NEW }, translateUi("＋ 建立新行程")),
    trips.map((t) => h("option", { value: t.id }, translateUi("@0@（@1@ 天）", [displayTripTitle(t), t.plan?.days?.length ?? 0]))),
  );
  const daySelect = h("select", { class: "select", id: "tp-day" });
  const nameInput = h("input", { class: "input", id: "tp-name", value: destination ? translateUi("@0@ 之旅", [translateUi(destination.name)]) : translateUi("我的新行程"), maxlength: 40 });
  const daysInput = h("select", { class: "select", id: "tp-days" }, Array.from({ length: 10 }, (_, i) => h("option", { value: i + 1, selected: i + 1 === (destination?.days?.min ?? 3) }, translateUi("@0@ 天", [i + 1]))));
  const newFields = h("div", { style: { display: "grid", gap: "12px" } },
    h("div", { class: "field" }, h("label", { for: "tp-name" }, translateUi("行程名稱")), nameInput),
    h("div", { class: "field" }, h("label", { for: "tp-days" }, translateUi("旅遊天數")), daysInput),
  );
  const dayField = h("div", { class: "field" }, h("label", { for: "tp-day" }, translateUi("加入到")), daySelect);

  const sync = () => {
    const isNew = tripSelect.value === NEW;
    newFields.hidden = !isNew;
    const days = isNew ? Number(daysInput.value) : store.getTrip(tripSelect.value)?.plan?.days?.length ?? 1;
    daySelect.replaceChildren(...Array.from({ length: days }, (_, i) => h("option", { value: i + 1 }, `Day ${i + 1}`)));
  };
  tripSelect.addEventListener("change", sync);
  daysInput.addEventListener("change", sync);
  if (trips.length) tripSelect.value = trips[0].id;
  sync();

  const submit = (close) => {
    let trip;
    if (tripSelect.value === NEW) {
      const days = Number(daysInput.value);
      trip = newTrip({
        name: nameInput.value.trim() || translateUi("我的新行程"),
        plan: emptyPlan({ destination: destination?.name ?? nameInput.value.trim(), destinationId: destination?.id ?? null, days }),
      });
    } else {
      trip = structuredClone(store.getTrip(tripSelect.value));
      if (!trip.plan) trip.plan = emptyPlan({ days: 1 });
    }
    const dayIdx = Number(daySelect.value) - 1;
    const day = trip.plan.days[dayIdx];
    const existing = new Set(day.activities.map((a) => a.placeId).filter(Boolean));
    const toAdd = activities.filter((a) => !a.placeId || !existing.has(a.placeId));
    day.activities.push(...toAdd);
    store.saveTrip(trip);
    close();
    toast(toAdd.length ? translateUi("已加入「@0@」Day @1@", [displayTripTitle(trip, destination), dayIdx + 1]) : translateUi("這些景點已經在行程中了"), {
      type: toAdd.length ? "success" : "info",
      action: { label: translateUi("開啟行程"), onClick: () => navigate(`/planner?trip=${trip.id}`) },
    });
  };

  openModal({
    title,
    body: [
      h("p", { class: "muted small" }, translateUi("要加入 @0@ 個地點：@1@", [activities.length, activities.map((a) => a.name).join("、")])),
      h("div", { class: "field" }, h("label", { for: "tp-trip" }, translateUi("選擇行程")), tripSelect),
      newFields,
      dayField,
    ],
    footer: (close) => [
      h("button", { class: "btn", type: "button", onClick: close }, translateUi("取消")),
      h("button", { class: "btn btn-primary", type: "button", onClick: () => submit(close) }, translateUi("加入行程")),
    ],
  });
}
