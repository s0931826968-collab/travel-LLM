import { translateUi } from "../core/i18n.js";
/** 隱私說明：網站收集什麼、存在哪裡、怎麼刪除。內容必須和實際行為一致，修改資料流程時要一起更新。 */
import { h, icon, mount } from "../core/dom.js";

const section = (ic, title, ...items) =>
  h("section", { class: "card card-pad" }, h("h2", { style: { fontSize: "var(--fs-h3, 1.15rem)", display: "flex", gap: "8px", alignItems: "center", marginBottom: "8px" } }, icon(ic), title), h("ul", { style: { display: "grid", gap: "6px", paddingLeft: "1.2em", listStyle: "disc" } }, items.map((t) => h("li", null, t))));

export function render(page) {
  mount(page, h("div", { class: "container", style: { maxWidth: "780px" } },
    h("header", { class: "page-head" }, h("h1", { style: { fontSize: "var(--fs-h2)" } }, translateUi("隱私說明")), h("p", null, translateUi("我們保存哪些資料、保存多久，以及你怎麼刪除。"))),
    h("div", { style: { display: "grid", gap: "16px", paddingBottom: "48px" } },
      section("message-circle", translateUi("AI 對話"),
        translateUi("你輸入的問題、最近的對話與目前的行程，會送到 Google Gemini 產生回答。請不要輸入證件號碼、付款資料等敏感內容。"),
        translateUi("我們的伺服器不保存問答內容，系統紀錄也只記錄字數，不記錄你輸入的文字。"),
        translateUi("未登入時，對話只存在你的瀏覽器。登入後，對話會跟著行程存到你的帳號，只有你的帳號可以讀取。"),
        translateUi("在行程規劃頁按「清除對話」，或刪除該行程，就會一併刪除對話。")),
      section("user-round", translateUi("會員資料"),
        translateUi("用 Google 登入時，我們會取得你的名稱、Email 與大頭貼。"),
        translateUi("你的行程、收藏、偏好與行李清單存在 Google Firebase。網站管理員可以看到帳號列表與使用次數。")),
      section("share-2", translateUi("分享的行程"),
        translateUi("按下「分享行程」時，行程名稱、日期、人數與每日安排（包含你寫的備註）會存到伺服器，並產生一個短連結。不包含預算支出、行李清單與 AI 對話。"),
        translateUi("任何拿到連結的人都能看，不需要登入。看的人不會知道是誰分享的。"),
        translateUi("連結預設從最後一次分享起保留 365 天。之後修改或刪除行程，不會影響已經分享出去的內容；清除雲端資料或刪除帳號時，連結會一起失效。")),
      section("gauge", translateUi("使用次數"),
        translateUi("為了計算每日 AI 次數，訪客的 IP 會先加密雜湊再儲存，不保存原始 IP。使用次數紀錄預設保留 30 天。")),
      section("camera", translateUi("行程照片"),
        translateUi("缺少照片時，伺服器會用地點名稱向維基百科查詢代表圖。瀏覽器載入縮圖時，Wikimedia 會收到你的 IP。點選照片可以查看作者及授權。")),
      section("map", translateUi("地圖與天氣"),
        translateUi("地圖圖磚與天氣資料由你的瀏覽器直接向 OpenStreetMap 與 Open-Meteo 取得，他們會看到你的 IP。"),
        translateUi("查詢地點座標時，由我們的伺服器代為查詢 OpenStreetMap，並保存查詢的地點名稱與結果，不記錄是誰查的。")),
      section("trash-2", translateUi("刪除與匯出"),
        translateUi("到「會員中心」可以匯出你的資料、清除雲端資料，或刪除帳號。刪除會立即生效，無法復原。"),
        translateUi("網站備份中可能還有刪除前的資料，備份最多保留 30 天。")),
      h("p", null, h("a", { class: "btn", href: "#/account" }, icon("user-round"), translateUi("前往會員中心"))),
    )));
}
