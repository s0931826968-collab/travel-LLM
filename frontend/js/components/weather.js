import { translateUi } from "../core/i18n.js";
import { h, icon, mount } from "../core/dom.js";
import { addDays, daysUntil, shortDate, toISODate } from "../lib/format.js";

/** WMO 天氣代碼 → 中文與圖示 */
function describe(code) {
  if (code === 0) return { label: translateUi("晴朗"), icon: "sun" };
  if (code <= 2) return { label: translateUi("晴時多雲"), icon: "cloud-sun" };
  if (code === 3) return { label: translateUi("陰天"), icon: "cloud" };
  if (code <= 48) return { label: translateUi("有霧"), icon: "cloud-fog" };
  if (code <= 57) return { label: translateUi("毛毛雨"), icon: "cloud-rain" };
  if (code <= 67) return { label: translateUi("下雨"), icon: "cloud-rain" };
  if (code <= 77) return { label: translateUi("下雪"), icon: "cloud-snow" };
  if (code <= 82) return { label: translateUi("陣雨"), icon: "cloud-rain" };
  if (code <= 86) return { label: translateUi("陣雪"), icon: "cloud-snow" };
  return { label: translateUi("雷雨"), icon: "cloud-lightning" };
}

const FORECAST_DAYS = 16; // Open-Meteo 免費預報最多 16 天

/**
 * 天氣資訊（Open-Meteo，免金鑰）
 *  - 沒有出發日期：顯示目前天氣 + 未來 7 天
 *  - 出發日期在預報範圍內：顯示旅程期間的預報
 *  - 超出預報範圍：清楚說明尚無預報，不顯示任何猜測值
 * @param {{lat: number, lng: number, startDate?: string|null, days?: number, compact?: boolean}} o
 */
export function WeatherWidget({ lat, lng, startDate = null, days = 7, compact = false }) {
  const root = h("div", { class: "weather", "aria-live": "polite" }, h("div", { class: "skeleton", style: { height: "64px" } }));
  load();
  return root;

  async function load() {
    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lng),
      current: "temperature_2m,weather_code",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      timezone: "auto",
    });
    const until = startDate ? daysUntil(startDate) : null;
    let note = null;
    let tripRange = false;
    if (startDate && until != null) {
      const end = addDays(startDate, Math.max(0, days - 1));
      const lastForecast = toISODate(new Date(Date.now() + (FORECAST_DAYS - 1) * 86400000));
      if (until > FORECAST_DAYS - 1) {
        note = translateUi("出發日（@0@）距今超過 @1@ 天，目前還沒有天氣預報，以下為當地現在的天氣。", [shortDate(startDate), FORECAST_DAYS]);
        params.set("forecast_days", "1");
      } else if (daysUntil(end) < 0) {
        note = translateUi("旅程日期已經過去，以下為當地現在的天氣。");
        params.set("forecast_days", "1");
      } else {
        const start = until < 0 ? toISODate(new Date()) : startDate;
        params.set("start_date", start);
        params.set("end_date", end > lastForecast ? lastForecast : end);
        tripRange = true;
        if (end > lastForecast) note = translateUi("預報只到 @0@，之後的日期尚無預報。", [shortDate(lastForecast)]);
      }
    } else {
      params.set("forecast_days", String(Math.min(days, FORECAST_DAYS)));
    }

    try {
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      render(data, note, tripRange);
    } catch {
      mount(root, h("p", { class: "muted small" }, icon("cloud"), translateUi(" 天氣服務暫時無法使用，其他功能不受影響。")));
    }
  }

  function render(data, note, tripRange) {
    const cur = data.current;
    const now = cur ? describe(cur.weather_code) : null;
    const daily = data.daily;
    const showDaily = tripRange || !note;
    mount(
      root,
      now && !compact
        ? h("div", { class: "weather-now" }, icon(now.icon), h("div", null, h("div", { class: "temp num" }, `${Math.round(cur.temperature_2m)}°C`), h("div", { class: "small muted" }, translateUi("目前 @0@", [now.label]))))
        : null,
      note ? h("p", { class: "small muted" }, note) : null,
      showDaily && daily?.time?.length
        ? h(
            "div",
            { class: "weather-days" },
            daily.time.map((t, i) => {
              const w = describe(daily.weather_code[i]);
              const rain = daily.precipitation_probability_max?.[i];
              return h(
                "div",
                { class: "weather-day", title: w.label },
                h("span", null, shortDate(t).replace(/（.）/, "")),
                icon(w.icon),
                h("b", { class: "num" }, `${Math.round(daily.temperature_2m_max[i])}° / ${Math.round(daily.temperature_2m_min[i])}°`),
                rain != null ? h("span", { class: "muted" }, translateUi("降雨 @0@%", [rain])) : null,
              );
            }),
          )
        : null,
      h("p", { class: "xs muted" }, h("span", { class: "src live" }, translateUi("即時資料")), translateUi(" 天氣資料："), h("a", { href: "https://open-meteo.com/", target: "_blank", rel: "noopener" }, "Open-Meteo")),
    );
  }
}
