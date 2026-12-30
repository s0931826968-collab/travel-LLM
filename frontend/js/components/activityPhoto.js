import { translateUi } from "../core/i18n.js";
import { h, icon } from "../core/dom.js";
import { api } from "../core/api.js";
import { haversineKm } from "../lib/format.js";
import { isSamePlace } from "../lib/trip.js";
import { dishOf, isDish } from "../../../shared/dishes.js";

const RETRY_MS = 15_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 每個時間軸共用查詢結果，重新排序或定位時不重複請求。
export function createActivityPhotos(lookup = api.placePhotos) {
  const cache = new Map();
  const pending = new Map();

  function flush() {
    const names = [...pending.keys()];
    for (let i = 0; i < names.length; i += 12) {
      const batch = names.slice(i, i + 12);
      // 失敗多半是維基暫時忙碌：等一下再試一次。等待期間重新排版也共用這次查詢，不會一直重送
      const result = lookup(batch).catch(() => wait(RETRY_MS).then(() => lookup(batch))).catch(() => {
        for (const name of batch) cache.delete(name);
        return {};
      });
      for (const name of batch) pending.get(name)(result.then((photos) => photos[name]));
    }
    pending.clear();
  }

  function find(name) {
    if (name.length < 2 || name.length > 80 || /[|#:<>{}[\]\n\r]/.test(name)) return null;
    if (!cache.has(name)) {
      if (!pending.size) queueMicrotask(flush);
      cache.set(name, new Promise((resolve) => pending.set(name, resolve)));
    }
    return cache.get(name);
  }

  return function thumbnail(activity, fallback, destinations = []) {
    const box = h("div", { class: "thumb" }, icon(fallback));
    const name = activity.name.trim();
    const local = destinations.find((d) => (activity.placeId ? d.id === activity.placeId : true) && isSamePlace(name, d))?.image;

    /** 顯示照片；dish 有值時是料理示意圖。回傳 false 代表這張不能用 */
    function show(photo, dish = null) {
      if (!photo?.url || !box.isConnected) return false;
      if (photo.location && activity.latitude != null && activity.longitude != null &&
          haversineKm(photo.location, { lat: activity.latitude, lng: activity.longitude }) > 10) return false;
      const image = new Image();
      const label = dish ? translateUi("@0@示意圖（不是@1@的照片）", [dish, name]) : name;
      image.alt = label;
      image.referrerPolicy = "no-referrer";
      image.onload = () => {
        if (!box.isConnected) return;
        const title = [label, photo.credit, photo.license].filter(Boolean).join(" · ");
        const link = /^https:\/\//.test(photo.sourceUrl ?? "");
        box.replaceChildren(link ? h("a", {
          href: photo.sourceUrl, target: "_blank", rel: "noopener noreferrer", title,
          "aria-label": title + "，查看照片來源與授權",
        }, image) : image);
        if (dish) box.append(h("span", { class: "thumb-note", "aria-hidden": "true" }, translateUi("示意圖")));
      };
      // 圖片下載成功才替換，失敗時原本的 SVG 仍在。
      image.src = photo.url;
      return true;
    }

    if (activity.imageUrl || local?.url) {
      const photo = !activity.imageUrl || local?.url === activity.imageUrl ? local : { url: activity.imageUrl };
      queueMicrotask(() => show(photo));
    } else {
      // 先用這個地點本身的照片；餐廳通常沒有，改用代表料理的示意圖（兩個一起查，只送一次請求）
      const dish = dishOf(activity);
      const exact = isDish(name) ? null : find(name);
      const sample = dish ? find(dish) : null;
      Promise.resolve(exact).then(async (photo) => show(photo) || (sample && show(await sample, dish)));
    }
    return box;
  };
}
