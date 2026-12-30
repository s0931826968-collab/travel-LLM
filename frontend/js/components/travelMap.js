import { translateUi } from "../core/i18n.js";
import { h, icon, refreshIcons } from "../core/dom.js";
import { dayColor } from "../lib/trip.js";

const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 貢獻者';

/** 地圖可拖曳的範圍：一個世界，避免左右重複 */
const WORLD = [[-85, -180], [85, 180]];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * 互動地圖（Leaflet + OpenStreetMap）
 *  - 行程活動：依天數上色、依順序編號
 *  - 景點之間以「虛線」連接，並清楚標示為示意連線（不是實際路線，也不代表交通時間）
 *  - 資料庫景點以灰色小圖釘顯示
 */
export class TravelMap {
  /** @param {HTMLElement} el @param {{onSelect?: (id: string) => void, legend?: boolean}} [opts] */
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;
    this.markers = new Map();
    this.ready = typeof window.L !== "undefined";
    if (!this.ready) {
      el.replaceChildren(h("div", { class: "state error" }, h("p", null, translateUi("地圖元件載入失敗，請重新整理頁面。"))));
      return;
    }
    const L = window.L;
    // 不讓世界地圖左右重複：限制拖曳範圍，最小縮放依容器寬度動態計算（見 onResize）
    this.map = L.map(el, {
      zoomControl: true,
      scrollWheelZoom: true,
      zoomSnap: 0.25,
      maxBounds: WORLD,
      maxBoundsViscosity: 1,
    }).setView([25, 121], 5);
    this.tiles = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(this.map);
    this.tiles.on("tileerror", () => this.onTileError?.());
    this.layer = L.layerGroup().addTo(this.map);
    this.addFullscreenControl();
    // 資訊卡的位置由 keepPopupInView 處理（Leaflet 內建的自動平移會被範圍限制彈回去）
    L.Popup.mergeOptions({ autoPan: false });
    this.map.on("popupopen", (e) => this.keepPopupInView(e.popup));
    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(el);
  }

  /** 容器大小改變：重算尺寸與最小縮放；建立時容器還沒有大小的話，現在補做對焦 */
  onResize() {
    const w = this.el.clientWidth;
    const hgt = this.el.clientHeight;
    if (!w || !hgt) return;
    this.map.invalidateSize();
    // 世界地圖邊長 = 256 × 2^zoom，至少要填滿容器的寬和高（手機直立時高度較長）
    this.map.setMinZoom(Math.ceil(Math.log2(Math.max(w, hgt) / 256) * 4) / 4);
    if (this.pendingFit) {
      const { bounds, zoom } = this.pendingFit;
      this.pendingFit = null;
      this.fit(bounds, zoom);
    }
  }

  /**
   * 讓資訊卡完整顯示，但地圖範圍永遠固定在一個世界：
   *  1. 先在範圍內平移地圖
   *  2. 平移到邊界還放不下（例如最左邊的夏威夷）→ 把資訊卡本身往內挪，箭頭仍指向圖釘
   */
  keepPopupInView(popup) {
    const base = window.L.Popup.prototype.options.offset;
    popup.options.offset = base;
    popup.update();
    const el = popup.getElement();
    const tip = el?.querySelector(".leaflet-popup-tip-container");
    if (tip) tip.style.marginLeft = "";
    requestAnimationFrame(() => {
      if (!el?.isConnected) return;
      const p = el.getBoundingClientRect();
      const box = this.el.getBoundingClientRect();
      const pad = 12;
      let dx = 0;
      let dy = 0;
      if (p.left < box.left + pad) dx = p.left - box.left - pad;
      else if (p.right > box.right - pad) dx = p.right - box.right + pad;
      if (p.top < box.top + pad) dy = p.top - box.top - pad;
      if (!dx && !dy) return;

      // 地圖在範圍內還能往各方向移動多少（像素）
      const view = this.map.getPixelBounds();
      const world = window.L.bounds(this.map.project(WORLD[0]), this.map.project(WORLD[1]));
      const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
      const panX = clamp(dx, Math.min(0, world.min.x - view.min.x), Math.max(0, world.max.x - view.max.x));
      const panY = clamp(dy, Math.min(0, world.min.y - view.min.y), Math.max(0, world.max.y - view.max.y));
      if (panX || panY) this.map.panBy([panX, panY]);

      // 剩下放不下的部分：資訊卡往內挪，箭頭反向移動以維持指向圖釘
      const rest = dx - panX;
      if (rest) {
        const shift = clamp(-rest, -(p.width / 2 - 28), p.width / 2 - 28);
        popup.options.offset = [base[0] + shift, base[1]];
        popup.update();
        const t = popup.getElement()?.querySelector(".leaflet-popup-tip-container");
        if (t) t.style.marginLeft = `${-20 - shift}px`;
      }
    });
  }

  /**
   * 允許從地圖把地點加入行程：
   *  - 點地圖空白處 → 用 OpenStreetMap 查出那裡的實際地名，選擇第幾天後加入
   *  - 資料庫景點的圖釘資訊卡也會出現「加入」
   * @param {{
   *   dayCount: () => number,
   *   reverse: (lat: number, lng: number) => Promise<{name: string, displayName: string, lat: number, lng: number, source: string}|null>,
   *   add: (place: {name: string, lat: number, lng: number, source: string, displayName?: string, destination?: any}, day: number) => void,
   * }} handler
   */
  enableAddFromMap(handler) {
    if (!this.ready) return;
    this.addHandler = handler;
    this.lastDay = 1;
    // 有資訊卡開著時，點地圖只是關掉它，不要接著查詢新地點
    this.map.on("popupopen", () => { this.popupOpen = true; });
    this.map.on("popupclose", () => { this.popupOpen = false; });
    this.map.on("mousedown touchstart", () => { this.closingPopup = this.popupOpen; });
    this.map.on("click", (e) => {
      if (this.closingPopup) { this.closingPopup = false; return; }
      this.onMapClick(e.latlng);
    });
    this.el.classList.add("map-can-add");
  }

  /** 「加入 Day N」的選單與按鈕；沒有行程時改顯示提示 */
  addControls(place) {
    const days = this.addHandler.dayCount();
    if (!days) return h("span", { class: "small muted" }, translateUi("先請 AI 規劃或建立空白行程，就能從地圖加入地點"));
    if (this.lastDay > days) this.lastDay = 1;
    const sel = h("select", { "aria-label": translateUi("加入第幾天") }, Array.from({ length: days }, (_, i) => h("option", { value: i + 1, selected: i + 1 === this.lastDay }, `Day ${i + 1}`)));
    const btn = h("button", { class: "btn btn-sm btn-primary", type: "button" }, icon("plus"), translateUi("加入行程"));
    btn.addEventListener("click", () => {
      const day = Number(sel.value);
      this.lastDay = day;
      this.map.closePopup();
      this.addHandler.add(place, day);
    });
    const row = h("div", { class: "map-add-row" }, sel, btn);
    refreshIcons(row);
    return row;
  }

  async onMapClick(latlng) {
    const L = window.L;
    const box = h("div", { class: "map-popup map-add" }, h("span", { class: "small" }, icon("loader-circle", "spin"), translateUi(" 正在查詢這個位置的地名…")));
    refreshIcons(box);
    const popup = L.popup().setLatLng(latlng).setContent(box).openOn(this.map);
    let place = null;
    let failed = false;
    try {
      place = await this.addHandler.reverse(latlng.lat, latlng.lng);
    } catch {
      failed = true;
    }
    if (!this.map.hasLayer(popup)) return; // 使用者已關閉或點了別處
    box.replaceChildren(
      ...(place
        ? [
            h("b", null, place.name),
            place.displayName && place.displayName !== place.name ? h("span", { class: "small muted" }, place.displayName) : null,
            this.addControls(place),
            h("span", { class: "xs muted" }, translateUi("地名與位置來自 OpenStreetMap")),
          ]
        : [h("span", { class: "small" }, failed ? translateUi("地圖定位服務暫時無法使用，請稍後再試") : translateUi("這個位置在 OpenStreetMap 上查不到地名，請點近一點的建築或地標"))]).filter(Boolean),
    );
    popup.update();
    this.keepPopupInView(popup);
  }

  get hasSize() {
    return this.el.clientWidth > 0 && this.el.clientHeight > 0;
  }

  addFullscreenControl() {
    const L = window.L;
    const self = this;
    const Ctl = L.Control.extend({
      options: { position: "topright" },
      onAdd() {
        const btn = L.DomUtil.create("button", "leaflet-bar");
        btn.type = "button";
        btn.style.cssText = "width:34px;height:34px;display:grid;place-items:center;background:var(--color-surface);color:var(--color-heading);cursor:pointer";
        btn.setAttribute("aria-label", translateUi("全螢幕地圖"));
        btn.title = translateUi("全螢幕地圖");
        btn.appendChild(icon("maximize-2"));
        L.DomEvent.on(btn, "click", (e) => {
          L.DomEvent.stop(e);
          self.toggleFullscreen(btn);
        });
        refreshIcons(btn);
        return btn;
      },
    });
    this.map.addControl(new Ctl());
  }

  toggleFullscreen(btn) {
    const target = this.el.closest("[data-map-shell]") ?? this.el;
    const on = !target.classList.contains("map-fullscreen");
    target.classList.toggle("map-fullscreen", on);
    btn.setAttribute("aria-label", on ? translateUi("結束全螢幕") : translateUi("全螢幕地圖"));
    btn.replaceChildren(icon(on ? "minimize-2" : "maximize-2"));
    refreshIcons(btn);
    const onKey = (e) => {
      if (e.key === "Escape") {
        this.toggleFullscreen(btn);
      }
    };
    if (on) document.addEventListener("keydown", onKey, { once: true });
    setTimeout(() => this.map.invalidateSize(), 50);
  }

  pin(label, color, extraClass = "") {
    return window.L.divIcon({
      className: "",
      html: `<div class="map-pin ${extraClass}" style="background:${color}"><span>${esc(label)}</span></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 30],
      popupAnchor: [0, -28],
    });
  }

  /**
   * 顯示行程
   * @param {any} plan
   * @param {{nearby?: any[], activeDay?: number|null, center?: {lat: number, lng: number}|null}} [opts]
   *   center：行程還沒有任何定位好的地點時，地圖對準的位置（例如目的地）
   */
  setPlan(plan, { nearby = [], activeDay = null, center = null } = {}) {
    if (!this.ready) return;
    const L = window.L;
    this.layer.clearLayers();
    this.markers.clear();
    const bounds = [];

    for (const d of nearby) {
      if (!d.location) continue;
      const m = L.marker([d.location.lat, d.location.lng], { icon: this.pin("•", "#64748b", "dest"), keyboard: true, title: translateUi(d.name), zIndexOffset: -100 })
        .bindPopup(() => h("div", { class: "map-popup map-add" },
          h("b", null, translateUi(d.name)),
          h("span", { class: "small" }, translateUi("@0@・@1@（資料庫景點）", [translateUi(d.country), translateUi(d.city)])),
          this.addHandler ? this.addControls({ name: d.name, lat: d.location.lat, lng: d.location.lng, source: translateUi("景點資料庫"), destination: d }) : null,
          h("a", { href: `#/destination/${encodeURIComponent(d.id)}` }, translateUi("查看景點")),
        ))
        .addTo(this.layer);
      if (!plan) bounds.push(m.getLatLng());
    }

    for (const day of plan?.days ?? []) {
      if (activeDay && day.day !== activeDay) continue;
      const color = dayColor(day.day);
      const pts = [];
      day.activities.forEach((a, i) => {
        if (a.latitude == null || a.longitude == null) return;
        const ll = L.latLng(a.latitude, a.longitude);
        pts.push(ll);
        bounds.push(ll);
        const m = L.marker(ll, { icon: this.pin(String(i + 1), color), title: `Day ${day.day}・${a.name}`, riseOnHover: true })
          .bindPopup(
            `<div class="map-popup"><span class="small">Day ${day.day}${a.time ? "・" + esc(a.time) : ""}</span><b>${esc(a.name)}</b>${a.description ? `<span class="small">${esc(a.description)}</span>` : ""}<span class="small">位置來源：${esc(a.geoSource ?? translateUi("未知"))}</span></div>`,
          )
          .on("click", () => this.opts.onSelect?.(a.id))
          .addTo(this.layer);
        this.markers.set(a.id, m);
      });
      if (pts.length > 1) {
        L.polyline(pts, { color, weight: 3, opacity: 0.75, dashArray: "6 8" })
          .bindTooltip(translateUi("示意連線（直線，非實際路線）"), { sticky: true })
          .addTo(this.layer);
      }
    }
    if (bounds.length) this.fit(bounds);
    else if (center) this.fit([[center.lat, center.lng]], 11); // 空白行程：對準目的地
    else if (!plan) this.fit([[25, 121]], 4); // 沒有地點時回到預設視野（台灣附近）
  }

  /** 只顯示景點（探索頁、詳細頁） */
  setDestinations(dests, { highlightId = null } = {}) {
    if (!this.ready) return;
    const L = window.L;
    this.layer.clearLayers();
    this.markers.clear();
    const bounds = [];
    for (const d of dests) {
      if (!d.location) continue;
      const hl = d.id === highlightId;
      const m = L.marker([d.location.lat, d.location.lng], {
        icon: this.pin(hl ? "★" : "•", hl ? "#c2410c" : "#0f766e", hl ? "" : "dest"),
        title: translateUi(d.name),
        zIndexOffset: hl ? 1000 : 0,
      })
        .bindPopup(
          `<div class="map-popup"><b>${esc(translateUi(d.name))}</b><span class="small">${esc(translateUi(d.country))}・${esc(translateUi(d.city))}</span>${d.bestSeason ? `<span class="small">${esc(translateUi("最佳季節：@0@", [translateUi(d.bestSeason)]))}</span>` : ""}${hl ? "" : `<a href="#/destination/${encodeURIComponent(d.id)}">${esc(translateUi("查看景點"))}</a>`}</div>`,
        )
        .addTo(this.layer);
      this.markers.set(d.id, m);
      bounds.push(m.getLatLng());
    }
    if (highlightId && this.markers.has(highlightId)) {
      this.fit([this.markers.get(highlightId).getLatLng()], 7);
    } else this.fit(bounds);
  }

  /** 縮放到涵蓋所有點；容器還沒有大小（尚未顯示）時，等有大小再做，否則會縮到最小 */
  fit(bounds, zoom = 13) {
    if (!bounds.length) return;
    if (!this.hasSize) {
      this.pendingFit = { bounds, zoom };
      return;
    }
    this.pendingFit = null;
    if (bounds.length === 1) this.map.setView(bounds[0], zoom);
    else this.map.fitBounds(window.L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 14 });
  }

  /** 定位到某個活動並開啟資訊卡；找不到座標時回傳 false */
  focus(id) {
    const m = this.markers.get(id);
    if (!m) return false;
    this.map.setView(m.getLatLng(), Math.max(this.map.getZoom(), 14), { animate: true });
    m.openPopup();
    return true;
  }

  invalidate() {
    this.map?.invalidateSize();
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.map?.remove();
  }
}

/** 地圖圖例 */
export function mapLegend(plan, { hasPlace = true, canAdd = false } = {}) {
  const days = plan?.days ?? [];
  if (!plan && !hasPlace) {
    return h("div", { class: "map-legend" }, h("span", { class: "muted" }, translateUi("還沒選地點：產生行程後，景點會標在地圖上")));
  }
  return h(
    "div",
    { class: "map-legend" },
    days.length
      ? h("div", { class: "days" }, days.map((d) => h("span", null, h("span", { class: "dot", style: { background: dayColor(d.day) } }), `Day ${d.day}`)))
      : null,
    h("span", { class: "muted" }, translateUi("虛線為景點間的示意連線，並非實際交通路線")),
    canAdd ? h("span", { class: "muted" }, translateUi("點地圖任一處或灰色圖釘，可以把地點加入行程")) : null,
  );
}
