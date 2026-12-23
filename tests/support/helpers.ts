import type { AddressInfo } from "node:net";
import { getAuth } from "firebase-admin/auth";
import { app } from "../../backend/app.js";
import { db } from "../../backend/firebase.js";

export async function startServer() {
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, { token, body, headers }: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const text = await res.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { /* SSE */ }
    return { status: res.status, headers: res.headers, text, data };
  };
  return { call, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/** 在 Auth 模擬器建立使用者並取得 ID Token */
export async function login(email: string) {
  const api = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts`;
  const post = async (action: string) => {
    const r = await fetch(`${api}:${action}?key=fake`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "test-password", returnSecureToken: true }) });
    return (await r.json()) as { localId: string; idToken: string };
  };
  const { localId: uid } = await post("signUp");
  await getAuth().updateUser(uid, { emailVerified: true });
  return { uid, token: (await post("signInWithPassword")).idToken };
}

export async function clearAll() {
  for (const c of await db.listCollections()) await db.recursiveDelete(c);
}
export const clearUsage = () => db.recursiveDelete(db.collection("usage"));
/** 串流結束後才結算，等到條件成立 */
export async function until<T>(fn: () => Promise<T | false | null | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("等待逾時");
    await new Promise((r) => setTimeout(r, 50));
  }
}
