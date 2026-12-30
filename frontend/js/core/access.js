import { translateUi } from "./i18n.js";
/**
 * 目前使用者的會員等級與可用功能（訪客／一般／VIP）。
 * 實際限制由後端執行（AI 次數、行程規劃、問答、分享行程）；這裡用來顯示剩餘次數，
 * 以及停用前端的按鈕（匯出 PDF 只在前端限制）。
 */
import { api } from "./api.js";
import { onAuthChange } from "./auth.js";

let state = null; // { tier, tierLabel, isAdmin, policy: { aiPerDay, features }, used, policies }
const listeners = new Set();
let seq = 0;

async function refresh() {
  const my = ++seq;
  try {
    const next = await api.access();
    if (my !== seq) return;
    state = next;
  } catch {
    if (my !== seq) return;
    state = null; // 拿不到時不擋功能（後端仍會檢查）
  }
  for (const fn of listeners) fn(state);
}

export function initAccess() {
  onAuthChange(() => refresh());
  window.addEventListener("ai:used", () => refresh());
}

export const access = () => state;

/** 訂閱等級變化；已有資料時立即呼叫一次 */
export function onAccess(fn) {
  listeners.add(fn);
  if (state) fn(state);
  return () => listeners.delete(fn);
}

/** 功能是否可用（資料還沒載入時先當作可用，由後端把關） */
export const can = (feature) => state?.policy?.features?.[feature] !== false;

/** 今日 AI 剩餘次數；null 代表不限或未知 */
export function aiRemaining() {
  const limit = state?.policy?.aiPerDay;
  return limit == null ? null : Math.max(0, limit - (state.used ?? 0));
}

/** 功能被等級關閉時的說明文字 */
export function lockedReason(featureLabel) {
  if (!state) return "";
  return state.tier === "guest" ? translateUi("訪客無法使用@0@，登入後即可使用", [featureLabel]) : translateUi("@0@無法使用@1@", [translateUi(state.tierLabel), featureLabel]);
}
