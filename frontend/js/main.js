import { initLanguage, translateUi } from "./core/i18n.js";
import { refreshIcons } from "./core/dom.js";
import { route, startRouter } from "./core/router.js";
import { toast } from "./core/toast.js";
import { initCompareTray } from "./components/compareTray.js";
import { prewarm } from "./core/api.js";
import { initNavbar } from "./components/navbar.js";
import { initAccount } from "./components/account.js";
import { initAuth } from "./core/auth.js";
import { initCloudSync } from "./core/cloudSync.js";
import { initAccess } from "./core/access.js";

// 頁面依需要才載入（code splitting）
route("home", "/", () => import("./pages/home.js"));
route("explore", "/explore", () => import("./pages/explore.js"));
route("destination", "/destination/:id", () => import("./pages/detail.js"));
route("planner", "/planner", () => import("./pages/planner.js"));
route("trips", "/trips", () => import("./pages/trips.js"));
route("favorites", "/favorites", () => import("./pages/favorites.js"));
route("quiz", "/quiz", () => import("./pages/quiz.js"));
route("compare", "/compare", () => import("./pages/compare.js"));
route("account", "/account", () => import("./pages/account.js"));
route("admin", "/admin", () => import("./pages/admin.js"));
route("share", "/s/:id", () => import("./pages/share.js"));
route("share", "/share/:code", () => import("./pages/share.js")); // 長網址（見 lib/share.js）
route("privacy", "/privacy", () => import("./pages/privacy.js"));
route("notfound", "/404", () => import("./pages/notfound.js"));

// 後端可能在休眠，先叫醒；離開一段時間再回到分頁時也一樣
prewarm();
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && prewarm());

initLanguage();
initNavbar();
initCompareTray();
refreshIcons();
startRouter();

// Google 登入與雲端同步（未設定 Firebase 網頁設定時自動停用，網站照常以訪客模式運作）
initCloudSync();
initAccount();
initAccess();
initAuth();

window.addEventListener("store:error", () => toast(translateUi("瀏覽器儲存空間已滿，最新變更可能沒有保存"), { type: "error" }));
