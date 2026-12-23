import { h, icon } from "../core/dom.js";
import { api } from "../core/api.js";
import { haversineKm } from "../lib/format.js";
import { isSamePlace } from "../lib/trip.js";

// 每個時間軸共用查詢結果，重新排序或定位時不重複請求。
export function createActivityPhotos(lookup = api.placePhotos) {
  const cache = new Map();
  const pending = new Map();

  function flush() {
    const names = [...pending.keys()];
    for (let i = 0; i < names.length; i += 12) {
      const batch = names.slice(i, i + 12);
      const result = lookup(batch).catch(() => {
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

    function show(photo) {
      if (!photo?.url || !box.isConnected) return;
      if (photo.location && activity.latitude != null && activity.longitude != null &&
          haversineKm(photo.location, { lat: activity.latitude, lng: activity.longitude }) > 10) return;
      const image = new Image();
      image.alt = name;
      image.referrerPolicy = "no-referrer";
      image.onload = () => {
        if (!box.isConnected) return;
        const title = [name, photo.credit, photo.license].filter(Boolean).join(" · ");
        const link = /^https:\/\//.test(photo.sourceUrl ?? "");
        box.replaceChildren(link ? h("a", {
          href: photo.sourceUrl, target: "_blank", rel: "noopener noreferrer", title,
          "aria-label": title + "，查看照片來源與授權",
        }, image) : image);
      };
      // 圖片下載成功才替換，失敗時原本的 SVG 仍在。
      image.src = photo.url;
    }

    if (activity.imageUrl || local?.url) {
      const photo = !activity.imageUrl || local?.url === activity.imageUrl ? local : { url: activity.imageUrl };
      queueMicrotask(() => show(photo));
    } else {
      find(name)?.then(show);
    }
    return box;
  };
}
