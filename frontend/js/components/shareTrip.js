import { translateUi } from "../core/i18n.js";
/** 分享行程：建立短網址，再開啟系統分享（不支援時複製）。行程規劃頁與「我的行程」共用 */
import { api } from "../core/api.js";
import { authReady, currentUser } from "../core/auth.js";
import { h, icon } from "../core/dom.js";
import { openModal } from "../core/modal.js";
import { toast } from "../core/toast.js";
import { copyText, longShareUrl, shareOrCopy, shareablePayload, shortShareUrl } from "../lib/share.js";
import { displayTripTitle } from "../lib/tripTitle.js";
import { allow } from "./featureGate.js";

const TIMEOUT_MS = 90_000; // 後端休眠時要等它啟動
const NOTE = translateUi("連結只包含行程內容，不含預算與清單。");

/** 改用長網址的情況：連不上、逾時、維護中、後端還沒更新到有這個 API、內容不符合格式 */
const serverFailed = (err) => !err.status || err.status >= 500 || [400, 404, 413].includes(err.status);

let busy = false;

export async function shareTrip(trip) {
  if (busy || !allow("share")) return;
  busy = true;
  let closeNotice = null;
  const timer = setTimeout(() => (closeNotice = toast(translateUi("正在建立分享連結…"), { type: "info", duration: TIMEOUT_MS })), 600);
  const stopNotice = () => {
    clearTimeout(timer);
    closeNotice?.();
    closeNotice = null;
  };
  const message = { title: displayTripTitle(trip), text: translateUi("@0@｜旅途小幫手", [displayTripTitle(trip)]) };
  try {
    await authReady(); // 剛打開網頁時，登入狀態可能還沒確認
    // 短網址要存到伺服器，只給會員用；後台開放訪客分享時，訪客用長網址
    const url = currentUser()
      ? shortShareUrl((await api.createShare(shareablePayload(trip), AbortSignal.timeout(TIMEOUT_MS))).id)
      : await longShareUrl(trip);
    stopNotice();
    const share = { ...message, url };
    const result = await shareOrCopy(share);
    if (result === "copied") toast(translateUi("已複製分享連結（@0@）", [NOTE.replace("。", "")]));
    // 等伺服器太久時，瀏覽器會要求使用者再按一次才能分享或複製
    else if (result === "failed") linkDialog(share, NOTE);
  } catch (err) {
    stopNotice();
    if (serverFailed(err)) linkDialog({ ...message, url: await longShareUrl(trip) }, translateUi("短連結暫時無法建立，先提供完整連結。網址比較長，但一樣能打開。"));
    else toast(err.message, { type: "error" });
  } finally {
    stopNotice();
    busy = false;
  }
}

/** 顯示連結，讓使用者自己按分享或複製 */
function linkDialog(share, note) {
  const input = h("input", { class: "input", value: share.url, readonly: true, "aria-label": translateUi("分享連結"), onFocus: () => input.select() });
  const copy = async (close) => {
    if (!(await copyText(share.url))) return input.focus();
    close();
    toast(translateUi("已複製分享連結"));
  };
  const system = async (close) => {
    if ((await shareOrCopy(share)) !== "failed") close();
  };
  openModal({
    title: translateUi("分享行程"),
    body: [h("p", { class: "small muted" }, note), input],
    footer: (close) => [
      h("button", { class: `btn${navigator.share ? "" : " btn-primary"}`, type: "button", onClick: () => copy(close) }, icon("copy"), translateUi("複製連結")),
      navigator.share ? h("button", { class: "btn btn-primary", type: "button", onClick: () => system(close) }, icon("share-2"), translateUi("分享")) : null,
    ],
  });
}
