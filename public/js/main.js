import { refreshIcons } from "./core/dom.js";
import { route, startRouter } from "./core/router.js";
import { toast } from "./core/toast.js";
import { initCompareTray } from "./components/compareTray.js";
import { initNavbar } from "./components/navbar.js";

// 頁面依需要才載入（code splitting）
route("home", "/", () => import("./pages/home.js"));
route("explore", "/explore", () => import("./pages/explore.js"));
route("destination", "/destination/:id", () => import("./pages/detail.js"));
route("planner", "/planner", () => import("./pages/planner.js"));
route("trips", "/trips", () => import("./pages/trips.js"));
route("favorites", "/favorites", () => import("./pages/favorites.js"));
route("quiz", "/quiz", () => import("./pages/quiz.js"));
route("compare", "/compare", () => import("./pages/compare.js"));
route("share", "/share/:code", () => import("./pages/share.js"));
route("notfound", "/404", () => import("./pages/notfound.js"));

initNavbar();
initCompareTray();
refreshIcons();
startRouter();

window.addEventListener("store:error", () => toast("瀏覽器儲存空間已滿，最新變更可能沒有保存", { type: "error" }));
