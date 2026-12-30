import { locale, translateUi } from "./i18n.js";
/**
 * Google 登入（Firebase Authentication）。
 * Firebase 網頁設定由後端 /api/config 提供（不是密鑰）；登入後取得的 ID Token
 * 只用來呼叫我們自己的後端，後端驗證後才讀寫 Firestore，前端不直接存取資料庫。
 */
import { api, setTokenProvider } from "./api.js";

const SDK = "https://www.gstatic.com/firebasejs/13.5.1";
let fb = null;
let auth = null;
let enabled = false;
/** undefined = 尚未確認登入狀態；null = 未登入 */
let user;
const listeners = new Set();

function set(u) {
  user = u;
  for (const fn of listeners) fn(user);
}

export async function initAuth() {
  let cfg = null;
  try {
    cfg = (await api.config()).firebase;
  } catch {
    /* 後端無法連線時視為未啟用 */
  }
  if (!cfg?.apiKey) {
    set(null);
    return false;
  }
  try {
    const [{ initializeApp }, mod] = await Promise.all([import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`)]);
    fb = mod;
    auth = fb.getAuth(initializeApp(cfg));
    auth.languageCode = locale;
    setTokenProvider(() => auth.currentUser?.getIdToken() ?? null);
    enabled = true;
    fb.onAuthStateChanged(auth, (u) => set(u ? { uid: u.uid, name: u.displayName, email: u.email, photo: u.photoURL } : null));
    return true;
  } catch (err) {
    console.warn(translateUi("無法載入 Firebase 登入元件"), err);
    set(null);
    return false;
  }
}

export const authEnabled = () => enabled;
export const currentUser = () => user;

/** 訂閱登入狀態；已確認狀態時會立即呼叫一次 */
export function onAuthChange(fn) {
  listeners.add(fn);
  if (user !== undefined) fn(user);
  return () => listeners.delete(fn);
}

/** 等到登入狀態確認完成（剛打開網頁時，登入元件還在載入） */
export function authReady() {
  if (user !== undefined) return Promise.resolve();
  return new Promise((resolve) => {
    const fn = () => {
      listeners.delete(fn);
      resolve();
    };
    listeners.add(fn);
  });
}

export async function signIn() {
  if (!enabled) throw new Error(translateUi("登入功能尚未設定"));
  const provider = new fb.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await fb.signInWithPopup(auth, provider);
  } catch (err) {
    if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") return;
    if (err.code === "auth/popup-blocked") return fb.signInWithRedirect(auth, provider);
    throw new Error(loginErrorMessage(err.code), { cause: err });
  }
}

export async function signOut() {
  if (enabled) await fb.signOut(auth);
}

function loginErrorMessage(code) {
  switch (code) {
    case "auth/operation-not-allowed":
    case "auth/configuration-not-found":
      return translateUi("Firebase 尚未啟用 Google 登入，請到 Firebase Console 開啟");
    case "auth/unauthorized-domain":
      return translateUi("這個網域尚未加入 Firebase 的授權網域");
    case "auth/network-request-failed":
      return translateUi("網路連線失敗，請稍後再試");
    default:
      return translateUi("登入失敗（@0@）", [code ?? "未知錯誤"]);
  }
}
