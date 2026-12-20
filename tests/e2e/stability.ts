// AI 穩定性與記憶體測試：連續 20 個問題、5 個同時提問、2 次行程規劃，記錄記憶體峰值與是否重啟。
// 會實際呼叫 Gemini（約 27 次），測試結束後刪除測試帳號與對話紀錄。
// 需要：伺服器以 ADMIN_EMAILS=e2e-admin@example.com AI_RATE_PER_MIN=200 啟動（管理員不受每日次數限制）。
// 用法：BASE_URL=http://localhost:3100/ LABEL=after npm run test:stability
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { db } from "../../src/firebase.js";

const BASE = process.env.BASE_URL ?? "http://localhost:3000/";
const LABEL = process.env.LABEL ?? "run";
// 連續提問的間隔：Gemini 免費額度每分鐘約 15 次，間隔 4.5 秒可避免測試本身觸發額度限制
const GAP_MS = Number(process.env.QUESTION_GAP_MS ?? 4500);
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "e2e-admin@example.com";
const stamp = Date.now();
const ADMIN_UID = `e2e-admin-${stamp}`;
const SESSION_PREFIX = `e2e-stability-${stamp}`;
const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "./serviceAccountKey.json";
const signerApp = initializeApp({ credential: cert(JSON.parse(readFileSync(keyFile, "utf8"))) }, "e2e-stability-signer");
const auth = getAdminAuth(signerApp);
const results: boolean[] = [];
const ok = (cond: unknown, msg: string) => { results.push(Boolean(cond)); console.log(cond ? "PASS" : "FAIL", msg); };

const QUESTIONS = [
  "推薦適合帶小孩去的日本景點",
  "第一次去歐洲，十天要怎麼安排？",
  "北歐看極光哪裡比較好？",
  "預算不高的東南亞海島推薦",
  "台灣有什麼適合登山健行的地方？",
  "京都秋天賞楓的景點有哪些？",
  "情侶蜜月適合去哪裡？",
  "冬天想泡溫泉，有什麼推薦？",
  "台南有哪些必吃美食？",
  "瑞士自由行要注意什麼？",
  "義大利有哪些世界遺產？",
  "一個人自助旅行推薦去哪個國家？",
  "韓國首爾三天兩夜行程",
  "美國國家公園推薦",
  "台北101附近有什麼好玩的？",
  "適合長輩的輕鬆旅遊行程",
  "泰國曼谷購物去哪裡？",
  "春天賞櫻推薦哪裡？",
  "加拿大洛磯山脈怎麼玩？",
  "花蓮太魯閣一日遊怎麼安排？",
];

const webKey = (await (await fetch(BASE + "api/config")).json()).firebase.apiKey as string;
async function idTokenFor(uid: string) {
  const custom = await auth.createCustomToken(uid);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${webKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }) });
  return (await r.json()).idToken as string;
}
const health = async () => (await fetch(BASE + "api/health")).json() as Promise<{ uptimeSec: number }>;

interface ChatResult { ms: number; status: number; sources: number; chars: number; error: string | null; degraded: boolean }
async function chat(token: string, message: string, i: number): Promise<ChatResult> {
  const t = Date.now();
  const res = await fetch(BASE + "api/chat", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ message, sessionId: `${SESSION_PREFIX}-${i}` }) });
  if (!res.ok || !res.body) return { ms: Date.now() - t, status: res.status, sources: 0, chars: 0, error: (await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`, degraded: false };
  const text = await res.text();
  let sources = 0, chars = 0, error: string | null = null, degraded = false;
  for (const block of text.split("\n\n")) {
    const ev = block.match(/^event: (\w+)/)?.[1];
    const data = block.match(/^data: (.*)$/m)?.[1];
    if (!ev || !data) continue;
    const d = JSON.parse(data);
    if (ev === "sources") { sources = d.sources.length; degraded = Boolean(d.degraded); }
    if (ev === "delta") chars += d.text.length;
    if (ev === "error") error = d.error;
  }
  return { ms: Date.now() - t, status: res.status, sources, chars, error, degraded };
}

await auth.createUser({ uid: ADMIN_UID, email: ADMIN_EMAIL, emailVerified: true, displayName: "穩定性測試" });
const report: Record<string, unknown> = { label: LABEL, at: new Date().toISOString() };
try {
  const token = await idTokenFor(ADMIN_UID);
  const system = async () => (await (await fetch(BASE + "api/admin/system", { headers: { Authorization: `Bearer ${token}` } })).json()).memoryMB;
  const startUptime = (await health()).uptimeSec;
  const mStart = await system();
  console.log(`啟動後記憶體：${mStart.rss} MB（峰值 ${mStart.peak} MB）`);

  // 1. 第一個問題（最容易出事：會第一次載入檢索相關資源）
  const first = await chat(token, QUESTIONS[0], 0);
  await new Promise((r) => setTimeout(r, 2500)); // 等記憶體取樣
  const mFirst = await system();
  ok(!first.error && first.chars > 0, `第一個問題正常回答（${first.ms} ms，${first.sources} 個來源${first.degraded ? "，關鍵字模式" : ""}）`);
  console.log(`第一個問題後記憶體：${mFirst.rss} MB（峰值 ${mFirst.peak} MB）`);

  // 2. 連續 19 個（共 20 個）
  const seq: ChatResult[] = [first];
  for (let i = 1; i < QUESTIONS.length; i++) {
    await new Promise((r) => setTimeout(r, GAP_MS));
    const r = await chat(token, QUESTIONS[i], i);
    seq.push(r);
    console.log(`  #${i + 1} ${r.error ? "✗ " + r.error : "✓"} ${r.ms} ms・來源 ${r.sources}・${r.chars} 字${r.degraded ? "・關鍵字模式" : ""}`);
  }
  await new Promise((r) => setTimeout(r, 2500));
  const mSeq = await system();
  const seqOk = seq.filter((r) => !r.error && r.chars > 0).length;
  ok(seqOk === 20, `連續 20 個問題成功 ${seqOk}/20`);
  ok(seq.every((r) => r.sources > 0), "每個問題都有檢索到景點");

  // 3. 5 個同時提問
  await new Promise((r) => setTimeout(r, 15_000));
  const par = await Promise.all(QUESTIONS.slice(0, 5).map((q, i) => chat(token, q, 100 + i)));
  await new Promise((r) => setTimeout(r, 2500));
  const mPar = await system();
  const parOk = par.filter((r) => !r.error && r.chars > 0).length;
  const parBusy = par.filter((r) => r.status === 503).length;
  ok(parOk + parBusy === 5 && parOk >= 3, `5 個同時提問：成功 ${parOk}，忙碌回應 ${parBusy}（${par.map((r) => r.ms).join("、")} ms）`);

  // 4. 行程規劃 2 次
  const plans = [];
  await new Promise((r) => setTimeout(r, 15_000));
  for (const request of ["台灣花蓮三天兩夜，喜歡自然風景", "日本京都四天，想看寺廟和賞楓"]) {
    const t = Date.now();
    const r = await fetch(BASE + "api/plan", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ request }) });
    const j = await r.json();
    plans.push({ ms: Date.now() - t, status: r.status, days: j.plan?.days?.length ?? 0, error: j.error ?? null });
  }
  ok(plans.every((p) => p.status === 200 && p.days > 0), `行程規劃 2 次成功（${plans.map((p) => `${p.days} 天／${p.ms} ms`).join("、")}）`);

  await new Promise((r) => setTimeout(r, 2500));
  const mEnd = await system();
  const endUptime = (await health()).uptimeSec;
  ok(endUptime >= startUptime, `測試期間伺服器沒有重新啟動（uptime ${startUptime} → ${endUptime} 秒）`);
  ok(mEnd.peak < 400, `記憶體峰值 ${mEnd.peak} MB（目標 < 400 MB）`);

  Object.assign(report, {
    memoryMB: { startup: mStart, afterFirst: mFirst, afterSequential: mSeq, afterParallel: mPar, end: mEnd },
    sequential: seq, parallel: par, plans,
    avgMs: Math.round(seq.reduce((n, r) => n + r.ms, 0) / seq.length),
  });
  console.log(`\n記憶體（MB）：啟動 ${mStart.rss}／第一題後 ${mFirst.rss}／連續 20 題後 ${mSeq.rss}／並行後 ${mPar.rss}／結束 ${mEnd.rss}；峰值 ${mEnd.peak}`);
  console.log(`平均回答時間：${report.avgMs} ms`);
} finally {
  mkdirSync("logs", { recursive: true });
  writeFileSync(`logs/stability-${LABEL}.json`, JSON.stringify(report, null, 2));
  const chats = await db.collection("chats").where("__name__", ">=", SESSION_PREFIX).where("__name__", "<", SESSION_PREFIX + "\uf8ff").get();
  for (const d of chats.docs) await db.recursiveDelete(d.ref);
  await db.recursiveDelete(db.collection("users").doc(ADMIN_UID)).catch(() => {});
  const usage = await db.collection("usage").where("uid", "==", ADMIN_UID).get();
  for (const d of usage.docs) await d.ref.delete();
  await auth.deleteUser(ADMIN_UID).catch(() => {});
  console.log(`已刪除測試帳號與 ${chats.size} 筆測試對話`);
  console.log(`\n${results.filter(Boolean).length}/${results.length} PASS`);
  setTimeout(() => process.exit(0), 300);
}
