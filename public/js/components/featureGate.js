/** 依會員等級開放的前端功能：被關閉時說明原因，訪客可直接登入 */
import { access, can, lockedReason } from "../core/access.js";
import { toast } from "../core/toast.js";
import { login } from "./account.js";

export const FEATURE_LABELS = { plan: "AI 行程規劃", chat: "AI 旅遊問答", pdf: "匯出 PDF／列印", share: "分享行程連結" };

/** 功能可用就回傳 true；不可用時跳出提示並回傳 false */
export function allow(feature) {
  if (can(feature)) return true;
  const guest = access()?.tier === "guest";
  toast(lockedReason(`「${FEATURE_LABELS[feature]}」`), { type: "info", action: guest ? { label: "登入", onClick: login } : undefined });
  return false;
}
