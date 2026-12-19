import { h, icon, refreshIcons } from "../core/dom.js";
import { store } from "../core/store.js";
import { toast } from "../core/toast.js";

/**
 * 收藏愛心按鈕；所有同一景點的按鈕會自動同步狀態
 * @param {{id: string, name: string, variant?: "glass"|"btn"|"icon"}} o
 */
export function FavoriteButton({ id, name, variant = "glass" }) {
  const label = () => (store.isFavorite(id) ? `取消收藏 ${name}` : `收藏 ${name}`);
  const cls = variant === "glass" ? "glass-btn fav-btn" : variant === "btn" ? "btn fav-btn" : "icon-btn fav-btn";
  const btn = h("button", { class: cls, type: "button", dataset: { favId: id } });
  const sync = () => {
    const on = store.isFavorite(id);
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", label());
    btn.title = label();
    if (variant === "btn") {
      btn.replaceChildren(icon("heart"), on ? "已收藏" : "收藏");
      refreshIcons(btn);
    }
  };
  if (variant !== "btn") btn.append(icon("heart"));
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const on = store.toggleFavorite(id);
    btn.classList.remove("pop");
    void btn.offsetWidth; // 重新觸發動畫
    if (on) btn.classList.add("pop");
    toast(on ? `已收藏「${name}」` : `已取消收藏「${name}」`, {
      action: on ? { label: "查看收藏", onClick: () => (location.hash = "#/favorites") } : undefined,
    });
  });
  sync();
  const unsub = store.subscribe((key) => {
    if (!btn.isConnected) return unsub();
    if (key === "favorites" || key === "*") sync();
  });
  return btn;
}
