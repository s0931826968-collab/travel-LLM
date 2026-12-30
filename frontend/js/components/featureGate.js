import { translateUi } from "../core/i18n.js";
/** 依會員等級開放的前端功能：被關閉時說明原因，訪客可直接登入 */
import { access, can, lockedReason } from "../core/access.js";
import { toast } from "../core/toast.js";
import { login } from "./account.js";

export const FEATURE_LABELS = { plan: translateUi("AI 行程規劃"), chat: translateUi("AI 旅遊問答"), pdf: translateUi("匯出 PDF／列印"), share: translateUi("分享行程連結") };

/** 功能可用就回傳 true；不可用時跳出提示並回傳 false */
export function allow(feature) {
  if (can(feature)) return true;
  const guest = access()?.tier === "guest";
  toast(lockedReason(`「${FEATURE_LABELS[feature]}」`), { type: "info", action: guest ? { label: translateUi("登入"), onClick: login } : undefined });
  return false;
}
