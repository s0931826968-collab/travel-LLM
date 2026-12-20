import { randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { FieldValue } from "firebase-admin/firestore";
import { pinoHttp } from "pino-http";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import { createAdminRouter } from "./admin.js";
import { FEATURE_LABELS, TIER_LABELS, consume, getPolicies, logDenied, usageKey, usageToday, type Feature } from "./access.js";
import { isAdmin, maybeUserOf, optionalUser, requireUser, tierOf, userOf } from "./auth.js";
import { aiErrorMessage } from "./errors.js";
import { geocode, reverseGeocode } from "./geocode.js";
import { streamAnswer } from "./llm.js";
import { logger } from "./logger.js";
import { memorySnapshot, startMemoryMonitor } from "./memory.js";
import { BusyError, createLimiter } from "./concurrency.js";
import { generatePlan, PlanSchema } from "./plan.js";
import { rateLimit } from "./rateLimit.js";
import { ProfileSchema, StateSchema, TripSchema, deleteAccount, deleteTrip, deleteUserData, importLocal, loadUser, saveState, saveTrip, updateProfile } from "./users.js";
import {
  getDestination,
  listDestinations,
  retrieve,
  type PublicDestination,
} from "./rag.js";

const app = express();
if (config.trustProxy) app.set("trust proxy", config.trustProxy);
app.use(express.json({ limit: "1mb" }));
const startedAt = Date.now();

// 每個 HTTP 請求自動寫一筆 log（含 request id、狀態碼、耗時）
app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const id = (req.headers["x-request-id"] as string) ?? randomUUID();
      res.setHeader("x-request-id", id);
      return id;
    },
    customLogLevel: (_req, res, err) =>
      err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
    autoLogging: { ignore: (req) => !req.url?.startsWith("/api") },
  }),
);

/**
 * 緊急維護模式（環境變數 MAINTENANCE_MODE=1）：網站與 API 一律回 503，只保留健康檢查。
 * 在 Render 改環境變數就能開關，不需要改程式或重新建置。
 */
if (config.maintenance) {
  const message = config.maintenanceMessage || "網站維護中，請稍後再回來。";
  app.use((req, res, next) => {
    if (req.path === "/api/health") return next();
    res.setHeader("Retry-After", "600");
    if (req.path.startsWith("/api/")) return res.status(503).json({ error: message, code: "maintenance" });
    const safe = message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    res.status(503).type("html").send(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>維護中｜旅途小幫手</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f7f9;color:#1f2937}main{text-align:center;padding:24px}h1{font-size:1.5rem}</style></head><body><main><h1>🛠️ 旅途小幫手維護中</h1><p>${safe}</p></main></body></html>`);
  });
  logger.warn({ message }, "MAINTENANCE_MODE is on");
}

app.use(express.static("public"));
// 前端用的第三方套件與共用模組（從 node_modules 提供，不依賴 CDN）
app.use("/shared", express.static("shared"));
app.use("/vendor/leaflet", express.static("node_modules/leaflet/dist"));
app.use("/vendor/sortablejs", express.static("node_modules/sortablejs"));
app.use("/vendor/lucide", express.static("node_modules/lucide/dist/umd"));

// AI 每個 IP 每分鐘上限（預設 20；壓力測試時可用 AI_RATE_PER_MIN 調高）
const aiLimiter = rateLimit({ windowMs: 60_000, max: Number(process.env.AI_RATE_PER_MIN ?? 20) });
/** AI 同時處理數上限＋記憶體保護（見 src/concurrency.ts） */
const aiSlots = createLimiter({
  max: config.aiMaxConcurrency,
  maxQueue: config.aiMaxQueue,
  waitMs: config.aiQueueWaitMs,
  memoryOk: () => memorySnapshot().rssMB < config.memoryRejectMB,
});
const BUSY_MESSAGE = "目前使用人數較多，請稍等幾秒再試一次。";
/** 取得 AI 處理名額；忙碌時回 503（還沒開始串流，所以可以回 JSON） */
async function takeAiSlot(req: Request, res: Response): Promise<(() => void) | null> {
  try {
    return await aiSlots.acquire();
  } catch (err) {
    if (!(err instanceof BusyError)) throw err;
    req.log.warn({ reason: err.reason, ...aiSlots.stats(), memory: memorySnapshot() }, "AI busy, request rejected");
    res.setHeader("Retry-After", "5");
    res.status(503).json({ error: BUSY_MESSAGE, code: "busy" });
    return null;
  }
}
const geoLimiter = rateLimit({ windowMs: 60_000, max: 120 });
const userLimiter = rateLimit({ windowMs: 60_000, max: 240 });
const adminLimiter = rateLimit({ windowMs: 60_000, max: 120 });

/**
 * AI 功能的等級檢查：功能開關＋每日次數（訪客、一般、VIP 的設定在後台「等級權限」調整）。
 * 管理員不受限制（仍會計數）。
 */
function aiGate(feature: Extract<Feature, "plan" | "chat">) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const u = maybeUserOf(res);
      const [tier, policies, admin] = await Promise.all([tierOf(u), getPolicies(), isAdmin(u)]);
      const policy = policies[tier];
      if (!admin && !policy.features[feature]) {
        logDenied("feature", { feature, tier, uid: u?.uid });
        return res.status(403).json({
          code: "feature_disabled",
          error: tier === "guest" ? `訪客無法使用「${FEATURE_LABELS[feature]}」，請先登入` : `${TIER_LABELS[tier]}無法使用「${FEATURE_LABELS[feature]}」`,
        });
      }
      const limit = admin ? null : policy.aiPerDay;
      const r = await consume(usageKey(u?.uid ?? null, req.ip), limit, u?.uid ?? null);
      if (!r.ok) {
        logDenied("quota", { feature, tier, uid: u?.uid, used: r.used });
        const normal = policies.normal.aiPerDay;
        const hint = tier === "guest" ? `登入後每天可使用${normal == null ? "不限次數" : ` ${normal} 次`}。` : "明天會重新計算。";
        return res.status(429).json({ code: "quota", error: `今天的 AI 使用次數已用完（${TIER_LABELS[tier]}每天 ${limit} 次）。${hint}` });
      }
      res.setHeader("X-AI-Remaining", limit == null ? "unlimited" : String(Math.max(0, limit - r.used)));
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** 景點清單快取 60 秒，減少 Firestore 讀取 */
let destCache: { at: number; data: PublicDestination[] } | null = null;
async function allDestinations(): Promise<PublicDestination[]> {
  if (destCache && Date.now() - destCache.at < 60_000) return destCache.data;
  const data = await listDestinations();
  destCache = { at: Date.now(), data };
  return data;
}

/** 健康檢查：Render 用它判斷新版本是否啟動成功；CI 用 commit 確認部署的是哪個版本 */
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: config.geminiModel, commit: config.commit, maintenance: config.maintenance, uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
});

app.get("/api/destinations", async (_req, res, next) => {
  try {
    res.json(await allDestinations());
  } catch (err) {
    next(err);
  }
});

app.get("/api/destinations/:id", async (req, res, next) => {
  try {
    const d = await getDestination(req.params.id);
    if (!d) {
      res.status(404).json({ error: "找不到這個景點" });
      return;
    }
    res.json(d);
  } catch (err) {
    next(err);
  }
});

const PlanRequest = z.object({
  request: z.string().max(1000).default(""),
  days: z.number().int().min(1).max(30).optional(),
  travelers: z.number().int().min(1).max(50).optional(),
  budget: z.number().int().min(0).max(10_000_000).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  currentPlan: PlanSchema.optional(),
  instruction: z.string().max(500).optional(),
});

/**
 * 產生或修改結構化行程（JSON）
 * 回傳 { plan, text, sources }；plan 為 null 時前端改顯示 text
 */
app.post("/api/plan", aiLimiter, optionalUser, aiGate("plan"), async (req, res) => {
  const parsed = PlanRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues });
    return;
  }
  const body = parsed.data;
  if (!body.request && !body.currentPlan) {
    res.status(400).json({ error: "請描述想去的地方或旅遊需求" });
    return;
  }
  const release = await takeAiSlot(req, res);
  if (!release) return;
  try {
    const query = [body.currentPlan?.destination, body.request, body.instruction].filter(Boolean).join(" ");
    const [{ docs }, all] = await Promise.all([retrieve(query), allDestinations()]);
    const known = new Map(all.map((d) => [d.id, d]));
    const result = await generatePlan(body, docs, known, AbortSignal.timeout(90_000));
    res.json({
      plan: result.plan,
      text: result.text,
      model: result.model,
      sources: docs.map(({ id, name, city, country }) => ({ id, name, city, country })),
    });
  } catch (err) {
    req.log.error({ err }, "Plan failed");
    res.status(502).json({ error: aiErrorMessage(err) });
  } finally {
    release();
  }
});

const GeocodeRequest = z.object({
  query: z.string().min(1).max(120),
  near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
});

/** 地點名稱 → 座標（OpenStreetMap Nominatim，含快取與限流） */
app.post("/api/geocode", geoLimiter, async (req, res) => {
  const parsed = GeocodeRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤" });
    return;
  }
  try {
    res.json({ result: await geocode(parsed.data.query, parsed.data.near) });
  } catch (err) {
    req.log.warn({ err }, "Geocode failed");
    res.status(502).json({ error: "地圖定位服務暫時無法使用" });
  }
});

const ReverseRequest = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

/** 座標 → 地名（使用者在地圖上點選地點時使用；OpenStreetMap Nominatim，含快取與限流） */
app.post("/api/reverse-geocode", geoLimiter, async (req, res) => {
  const parsed = ReverseRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤" });
    return;
  }
  try {
    res.json({ result: await reverseGeocode(parsed.data.lat, parsed.data.lng) });
  } catch (err) {
    req.log.warn({ err }, "Reverse geocode failed");
    res.status(502).json({ error: "地圖定位服務暫時無法使用" });
  }
});

const ChatRequest = z.object({
  sessionId: z.string().max(100).optional(),
  message: z.string().min(1).max(2000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() }))
    .max(40)
    .default([]),
});

/**
 * 聊天 API（Server-Sent Events 串流）
 * 事件：sources → delta (多次) → done；出錯時送 error
 */
app.post("/api/chat", aiLimiter, optionalUser, aiGate("chat"), async (req, res) => {
  const parsed = ChatRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues });
    return;
  }
  const { message, history } = parsed.data;
  const sessionId = parsed.data.sessionId ?? randomUUID();
  const release = await takeAiSlot(req, res);
  if (!release) return;

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  // 逾時 90 秒，或使用者關掉頁面時，中止 Gemini 請求
  const clientGone = new AbortController();
  res.on("close", () => clientGone.abort());
  const signal = AbortSignal.any([AbortSignal.timeout(90_000), clientGone.signal]);
  const send = (event: string, data: unknown) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  try {
    // 1) Retrieve：向量檢索相關景點
    const { docs, mode } = await retrieve(message);
    send("sources", {
      sessionId,
      degraded: mode === "keyword",
      sources: docs.map(({ id, name, city, country }) => ({ id, name, city, country })),
    });

    // 2) Generate：把檢索結果交給 Gemini 產生回答
    const result = await streamAnswer(
      history,
      message,
      docs,
      (delta) => send("delta", { text: delta }),
      signal,
    );

    // 3) 存到 Firestore：chats/{sessionId}/messages
    const session = db.collection(COLLECTIONS.chats).doc(sessionId);
    await session.set({ updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await session.collection("messages").add({
      question: message,
      answer: result.text,
      sources: docs.map((d) => d.id),
      model: result.model,
      stopReason: result.stopReason,
      usage: result.usage,
      createdAt: FieldValue.serverTimestamp(),
    });

    send("done", { sessionId, stopReason: result.stopReason, usage: result.usage });
  } catch (err) {
    if (clientGone.signal.aborted) {
      req.log.info({ sessionId }, "Client disconnected, request aborted");
      return;
    }
    req.log.error({ err, sessionId }, "Chat failed");
    const msg = aiErrorMessage(err);
    send("error", { error: msg });
  } finally {
    release();
    res.end();
  }
});

// 統一錯誤處理
/* ------------------------------------------------------------------ */
/* 前端設定與會員資料（Google 登入）                                     */
/* ------------------------------------------------------------------ */

/** 前端需要的 Firebase 網頁設定（不是密鑰）；未設定時前端會隱藏登入功能 */
app.get("/api/config", (_req, res) => {
  res.json({ firebase: config.firebaseWeb });
});

/** 目前使用者的等級、可用功能與今日 AI 次數（訪客也可呼叫） */
app.get("/api/access", userLimiter, optionalUser, async (req, res, next) => {
  try {
    const u = maybeUserOf(res);
    const [tier, policies, admin] = await Promise.all([tierOf(u), getPolicies(), isAdmin(u)]);
    const used = await usageToday(usageKey(u?.uid ?? null, req.ip));
    const policy = admin ? { aiPerDay: null, features: Object.fromEntries(Object.keys(policies[tier].features).map((k) => [k, true])) } : policies[tier];
    res.json({ tier, tierLabel: TIER_LABELS[tier], isAdmin: admin, policy, used, policies });
  } catch (err) {
    next(err);
  }
});

/** 管理後台：景點新刪改查、首頁精選（只有 ADMIN_EMAILS 名單中的帳號可以使用） */
app.use("/api/admin", adminLimiter, createAdminRouter({ onChange: () => (destCache = null) }));

app.use("/api/me", userLimiter, requireUser);

/** 取得會員的所有資料（第一次呼叫時建立會員文件） */
app.get("/api/me", async (_req, res, next) => {
  try {
    const u = userOf(res);
    const data = await loadUser(u);
    res.json({ user: u, ...data, account: { ...data.account, isAdmin: await isAdmin(u), tier: await tierOf(u) } });
  } catch (err) {
    next(err);
  }
});

/** 第一次登入：把瀏覽器中的訪客資料合併到雲端 */
const ImportRequest = z.object({ state: StateSchema, trips: z.array(TripSchema).max(200) });
app.post("/api/me/import", async (req, res, next) => {
  const parsed = ImportRequest.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues.slice(0, 5) });
  try {
    const u = userOf(res);
    const data = await importLocal(u, parsed.data);
    res.json({ user: u, ...data, account: { ...data.account, isAdmin: await isAdmin(u), tier: await tierOf(u) } });
  } catch (err) {
    next(err);
  }
});

/** 更新收藏、清單、最近瀏覽、偏好、比較清單（可只傳部分欄位） */
app.put("/api/me/state", async (req, res, next) => {
  const parsed = StateSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues.slice(0, 5) });
  try {
    await saveState(userOf(res).uid, parsed.data);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.put("/api/me/trips/:id", async (req, res, next) => {
  const parsed = TripSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.id !== req.params.id) return res.status(400).json({ error: "行程資料格式錯誤", issues: parsed.success ? [] : parsed.error.issues.slice(0, 5) });
  try {
    await saveTrip(userOf(res).uid, parsed.data);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.delete("/api/me/trips/:id", async (req, res, next) => {
  try {
    await deleteTrip(userOf(res).uid, String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** 修改暱稱等會員資料 */
app.put("/api/me/profile", async (req, res, next) => {
  const parsed = ProfileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "暱稱最多 30 個字", issues: parsed.error.issues.slice(0, 5) });
  try {
    res.json(await updateProfile(userOf(res).uid, parsed.data));
  } catch (err) {
    next(err);
  }
});

/** 刪除帳號（雲端資料＋登入帳號，無法復原） */
app.delete("/api/me/account", async (_req, res, next) => {
  try {
    await deleteAccount(userOf(res).uid);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** 刪除自己在雲端的所有資料 */
app.delete("/api/me", async (_req, res, next) => {
  try {
    await deleteUserData(userOf(res).uid);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  req.log.error({ err }, "Unhandled error");
  res.status(500).json({ error: "伺服器發生錯誤" });
});

app.listen(config.port, () => {
  startMemoryMonitor();
  logger.info(`🌏 Travel RAG server running at http://localhost:${config.port}`);
});

process.on("unhandledRejection", (reason) => logger.error({ reason }, "Unhandled rejection"));
