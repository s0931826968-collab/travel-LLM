import { allowsTravel, travelOnlyMessage } from "./travelGuard.js";
/** Express 應用程式：中介軟體與 API 路由（啟動在 server.ts）。API 規格見 backend/openapi.ts、/api/openapi.json */
import { randomUUID } from "node:crypto";
import { ApiError } from "@google/genai";
import express, { type NextFunction, type Request, type Response } from "express";
import { pinoHttp } from "pino-http";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import { createAdminRouter } from "./admin.js";
import { FEATURE_LABELS, TIER_LABELS, consume, getPolicies, logDenied, refund, usageKey, usageToday, type Feature, type Tier } from "./access.js";
import { reserve, type AiKind, type AiUsage } from "./aiBudget.js";
import { adminRole, isAdmin, maybeUserOf, optionalUser, requireUser, tierOf, userOf, type AuthUser } from "./auth.js";
import { scheduleCatalogPublish } from "./catalogPublish.js";
import { aiErrorMessage } from "./errors.js";
import { placePhotos } from "./placePhotos.js";
import { geocode, reverseGeocode } from "./geocode.js";
import { streamAnswer } from "./llm.js";
import { logger } from "./logger.js";
import { memorySnapshot } from "./memory.js";
import { count, metricsMiddleware } from "./metrics.js";
import { openApiDocument } from "./openapi.js";
import { BusyError, createLimiter } from "./concurrency.js";
import { generatePlan, planInputTooLarge } from "./plan.js";
import { rateLimit } from "./rateLimit.js";
import { RESTARTING_MESSAGE, aiDrain } from "./shutdown.js";
import { createStaleCache } from "./staleCache.js";
import { ChatRequest, PhotoRequest, GeocodeRequest, ImportRequest, PlanRequestSchema, ReverseRequest, ShareRequest } from "./requests.js";
import { corsMiddleware, securityMiddleware } from "./security.js";
import { createShare, getShare } from "./shares.js";
import { ProfileSchema, StateSchema, TripSchema, deleteAccount, deleteTrip, deleteUserData, importLocal, loadUser, saveState, saveTrip, updateProfile, type AccountInfo } from "./users.js";
import { getDestination, listDestinations, retrievalQuery, retrieve, type PublicDestination } from "./rag.js";

export const app = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", config.trustProxy);
const startedAt = Date.now();

// 每個 HTTP 請求自動寫一筆 log（含 request id、狀態碼、耗時）。不記錄 IP、標頭與內容，避免 log 留下個人資料
app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const given = String(req.headers["x-request-id"] ?? "");
      const id = /^[\w-]{1,64}$/.test(given) ? given : randomUUID();
      res.setHeader("x-request-id", id);
      return id;
    },
    serializers: {
      // 分享代碼等於打開行程的鑰匙，不寫進 log
      req: (req) => ({ id: req.id, method: req.method, url: req.url?.replace(/^(\/api\/shares\/).+/, "$1…") }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
    customLogLevel: (_req, res, err) =>
      err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
    autoLogging: { ignore: (req) => !req.url?.startsWith("/api") },
  }),
);
app.use(securityMiddleware, corsMiddleware, metricsMiddleware);
// AI 請求的內容上限較小；其他 API（例如同步行程）上限 1 MB
app.use(["/api/chat", "/api/plan"], express.json({ limit: "300kb" }));
app.use(express.json({ limit: "1mb" }));

/**
 * 緊急維護模式（環境變數 MAINTENANCE_MODE=1）：API 一律回 503，只保留健康檢查。
 * 在 Render 改環境變數就能開關，不需要改程式或重新建置。
 */
if (config.maintenance) {
  const message = config.maintenanceMessage || "網站維護中，請稍後再回來。";
  app.use((req, res, next) => {
    if (req.path === "/api/health") return next();
    res.setHeader("Retry-After", "600");
    return res.status(503).json({ error: message, code: "maintenance" });
  });
  logger.warn({ message }, "MAINTENANCE_MODE is on");
}

// AI 每個 IP 每分鐘上限（預設 20；壓力測試時可用 AI_RATE_PER_MIN 調高）
const aiLimiter = rateLimit({ windowMs: 60_000, max: config.aiRatePerMin });
/** AI 同時處理數上限＋記憶體保護（見 backend/concurrency.ts） */
const aiSlots = createLimiter({
  max: config.aiMaxConcurrency,
  maxQueue: config.aiMaxQueue,
  waitMs: config.aiQueueWaitMs,
  memoryOk: () => memorySnapshot().rssMB < config.memoryRejectMB,
});
const BUSY_MESSAGE = "目前使用人數較多，請稍等幾秒再試一次。";
const geoLimiter = rateLimit({ windowMs: 60_000, max: 120 });
const userLimiter = rateLimit({ windowMs: 60_000, max: 240 });
const adminLimiter = rateLimit({ windowMs: 60_000, max: 120 });

/** 這個等級不能使用的功能：回 403 並說明原因 */
function denyFeature(res: Response, feature: Feature, tier: Tier) {
  logDenied("feature", { feature, tier, uid: maybeUserOf(res)?.uid });
  res.status(403).json({
    code: "feature_disabled",
    error: tier === "guest" ? `訪客無法使用「${FEATURE_LABELS[feature]}」，請先登入` : `${TIER_LABELS[tier]}無法使用「${FEATURE_LABELS[feature]}」`,
  });
}

/** AI 執行時回報用量；沒有回報代表還沒送出，不扣額度 */
interface AiRun {
  usage: AiUsage | null;
}

/**
 * 執行一次 AI 請求，依序檢查：等級功能開關 → 個人每日次數 → 全站每日額度 → 同時處理名額。
 * 任何一關沒過，或 Gemini 沒有實際執行，都會退回已扣的次數與額度。
 */
function runAi(kind: AiKind, req: Request, res: Response, work: (run: AiRun) => Promise<void>): Promise<void> {
  if (aiDrain.isDraining()) {
    res.setHeader("Retry-After", "60");
    res.status(503).json({ error: RESTARTING_MESSAGE, code: "busy" });
    return Promise.resolve();
  }
  return aiDrain.track(executeAi(kind, req, res, work));
}

async function executeAi(kind: AiKind, req: Request, res: Response, work: (run: AiRun) => Promise<void>) {
  const u = maybeUserOf(res);
  const [tier, policies, admin] = await Promise.all([tierOf(u), getPolicies(), isAdmin(u)]);
  const policy = policies[tier];
  if (!admin && !policy.features[kind]) return denyFeature(res, kind, tier);

  const key = usageKey(u?.uid ?? null, req.ip);
  const limit = admin ? null : policy.aiPerDay;
  const mine = await consume(key, limit, u?.uid ?? null);
  if (!mine.ok) {
    logDenied("quota", { feature: kind, tier, uid: u?.uid, used: mine.used });
    const normal = policies.normal.aiPerDay;
    const hint = tier === "guest" ? `登入後每天可使用${normal == null ? "不限次數" : ` ${normal} 次`}。` : "明天會重新計算。";
    res.status(429).json({ code: "quota", error: `今天的 AI 使用次數已用完（${TIER_LABELS[tier]}每天 ${limit} 次）。${hint}` });
    return;
  }

  const run: AiRun = { usage: null };
  let budget: Awaited<ReturnType<typeof reserve>> = null;
  let release: (() => void) | null = null;
  try {
    budget = await reserve(kind);
    if (!budget) {
      count("aiGlobalQuota");
      res.status(429).json({ code: "global_quota", error: "今天全站的 AI 額度已用完，明天會重新計算。景點、行程與收藏等其他功能可以照常使用。" });
      return;
    }
    try {
      release = await aiSlots.acquire();
    } catch (err) {
      if (!(err instanceof BusyError)) throw err;
      count("aiBusy");
      req.log.warn({ reason: err.reason, ...aiSlots.stats(), memory: memorySnapshot() }, "AI busy, request rejected");
      res.setHeader("Retry-After", "5");
      res.status(503).json({ error: BUSY_MESSAGE, code: "busy" });
      return;
    }
    res.setHeader("X-AI-Remaining", limit == null ? "unlimited" : String(Math.max(0, limit - mine.used)));
    await work(run);
  } finally {
    release?.();
    if (run.usage) {
      count("inputTokens", run.usage.inputTokens);
      count("outputTokens", run.usage.outputTokens + run.usage.thinkingTokens);
    }
    // 結算失敗時預留量會留在帳上（寧可少用，不會多花），不影響已完成的回答
    await Promise.all([budget?.settle(run.usage), run.usage ? null : refund(key)]).catch((err) => req.log.error({ err }, "AI usage settlement failed"));
  }
}

/** 景點清單快取 60 秒，減少 Firestore 讀取；資料庫暫時失敗時沿用上一份 */
const destCache = createStaleCache<PublicDestination[]>({
  load: listDestinations,
  ttlMs: 60_000,
  onStale: (err) => logger.warn({ err: (err as Error).message }, "Catalog refresh failed, serving the previous copy"),
});
const allDestinations = destCache.get;

/** 啟動後先連上資料庫並載入常用資料，第一位使用者不用等（失敗不影響啟動，之後的請求會再試） */
export async function warmUp() {
  const t = Date.now();
  await Promise.all([allDestinations(), getPolicies()]);
  logger.info({ ms: Date.now() - t }, "Warm-up done");
}

/** 健康檢查：Render 用它判斷新版本是否啟動成功；CI 用 commit 確認部署的是哪個版本 */
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: config.geminiModel, commit: config.commit, maintenance: config.maintenance, uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
});

/** 給外部監控用：連資料庫也一起檢查（結果快取 30 秒）。Render 的部署檢查仍用 /api/health，避免資料庫短暫異常擋住部署 */
let ready: { at: number; ok: boolean } | null = null;
app.get("/api/ready", async (req, res) => {
  if (!ready || Date.now() - ready.at > 30_000) {
    const ok = await Promise.race([
      db.collection(COLLECTIONS.settings).doc("tiers").get().then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 5000).unref()),
    ]).catch((err) => (req.log.error({ err }, "Readiness check failed"), false));
    ready = { at: Date.now(), ok };
  }
  res.status(ready.ok ? 200 : 503).json({ ok: ready.ok, database: ready.ok });
});

app.get("/api/openapi.json", (_req, res) => {
  res.json(openApiDocument());
});

/** 公開的景點目錄可以讓瀏覽器與 CDN 快取；過期後先用舊的、背景更新 */
const CATALOG_CACHE = "public, max-age=60, stale-while-revalidate=600";
app.get("/api/destinations", async (_req, res, next) => {
  try {
    const list = await allDestinations();
    res.setHeader("Cache-Control", CATALOG_CACHE);
    res.json(list);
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
    res.setHeader("Cache-Control", CATALOG_CACHE);
    res.json(d);
  } catch (err) {
    next(err);
  }
});

/**
 * 產生或修改結構化行程（JSON）
 * 回傳 { plan, text, sources }；plan 為 null 時前端改顯示 text
 */
app.post("/api/plan", aiLimiter, optionalUser, async (req, res) => {
  const parsed = PlanRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues.slice(0, 5) });
    return;
  }
  const body = parsed.data;
  if (!body.request && !body.currentPlan) {
    res.status(400).json({ error: "請描述想去的地方或旅遊需求" });
    return;
  }
  if (planInputTooLarge(body)) {
    res.status(413).json({ error: "行程內容太長，AI 一次處理不了。請減少天數或活動數量後再試。", code: "input_too_large" });
    return;
  }
  if (body.regenerateDay && !(body.instruction && body.currentPlan?.days[body.regenerateDay - 1])) {
    res.status(400).json({ error: "找不到要重新規劃的那一天" });
    return;
  }
  const prompts = [body.request, body.instruction].filter((v): v is string => Boolean(v?.trim()));
  if (!prompts.length || !prompts.every((prompt) => allowsTravel(prompt, Boolean(body.currentPlan)))) {
    res.status(422).json({ code: "travel_only", error: travelOnlyMessage(body.language) });
    return;
  }
  await runAi("plan", req, res, async (run) => {
    try {
      const query = [body.currentPlan?.destination, body.request, body.instruction].filter(Boolean).join(" ");
      const [{ docs }, all] = await Promise.all([retrieve(query), allDestinations()]);
      const known = new Map(all.map((d) => [d.id, d]));
      const result = await generatePlan(body, docs, known, AbortSignal.any([AbortSignal.timeout(90_000), aiDrain.signal]), (usage) => (run.usage = usage));
      if (result.refused) {
        res.status(422).json({ code: "travel_only", error: result.text });
        return;
      }
      count("aiOk");
      res.json({
        plan: result.plan,
        text: result.text,
        model: result.model,
        sources: docs.map(({ id, name, city, country }) => ({ id, name, city, country })),
      });
    } catch (err) {
      if (err instanceof ApiError) run.usage = null; // Gemini 直接回錯誤，沒有計費
      count("aiFailed");
      req.log.error({ err }, "Plan failed");
      const restarting = aiDrain.signal.aborted;
      res.status(restarting ? 503 : 502).json({ error: restarting ? RESTARTING_MESSAGE : aiErrorMessage(err) });
    }
  });
});

/**
 * 聊天 API（Server-Sent Events 串流）
 * 事件：sources → delta (多次) → done；出錯時送 error
 * 隱私：伺服器不保存問答內容。會員的對話跟著行程存在 users/{uid}/trips，由本人的帳號管理與刪除。
 */
app.post("/api/chat", aiLimiter, optionalUser, async (req, res) => {
  const parsed = ChatRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues.slice(0, 5) });
    return;
  }
  const { message, trip, language } = parsed.data;
  const history = parsed.data.history.filter((turn) => turn.role === "assistant" || allowsTravel(turn.content, true));
  if (!allowsTravel(message, Boolean(trip) || history.some((turn) => turn.role === "user" && allowsTravel(turn.content)))) {
    res.status(422).json({ code: "travel_only", error: travelOnlyMessage(language) });
    return;
  }
  // 排隊等待期間使用者就可能離開，所以在取得名額之前就開始監聽
  const clientGone = new AbortController();
  res.on("close", () => clientGone.abort());

  await runAi("chat", req, res, async (run) => {
    if (clientGone.signal.aborted) return;
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    // 逾時 90 秒，或使用者關掉頁面時，中止 Gemini 請求
    const signal = AbortSignal.any([AbortSignal.timeout(90_000), clientGone.signal, aiDrain.signal]);
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    let produced = false;
    try {
      // 1) Retrieve：只用問題檢索（必要時加上行程目的地），整份行程只給 Gemini 參考，不參與檢索
      const places = trip ? await allDestinations().catch(() => []) : [];
      const { docs, mode } = await retrieve(retrievalQuery(message, trip?.destination, places));
      send("sources", {
        degraded: mode === "keyword",
        sources: docs.map(({ id, name, city, country }) => ({ id, name, city, country })),
      });
      // 2) Generate：把檢索結果交給 Gemini 產生回答
      const result = await streamAnswer(
        history,
        message,
        docs,
        (delta) => {
          produced = true;
          send("delta", { text: delta });
        },
        signal,
        (usage) => (run.usage = usage),
        trip,
        language,
      );
      count("aiOk");
      send("done", { stopReason: result.stopReason, usage: result.usage });
    } catch (err) {
      if (err instanceof ApiError && !produced) run.usage = null; // Gemini 直接回錯誤，沒有計費
      if (clientGone.signal.aborted) {
        req.log.info("Client disconnected, request aborted");
        return;
      }
      count("aiFailed");
      req.log.error({ err }, "Chat failed");
      send("error", { error: aiDrain.signal.aborted ? RESTARTING_MESSAGE : aiErrorMessage(err) });
    } finally {
      res.end();
    }
  });
});



const photoLimiter = rateLimit({ windowMs: 60_000, max: 20 });
app.post("/api/place-photos", photoLimiter, async (req, res) => {
  const parsed = PhotoRequest.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "地點名稱格式錯誤" });
  try {
    return res.json(await placePhotos([...new Set(parsed.data.names)]));
  } catch (err) {
    req.log.warn({ err }, "Place photos failed");
    return res.status(502).json({ error: "暫時無法取得照片" });
  }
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


/** 讀取分享的行程（不用登入；建立短網址是 POST /api/me/shares） */
const shareReadLimiter = rateLimit({ windowMs: 60_000, max: 120 });
app.get("/api/shares/:id", shareReadLimiter, async (req, res, next) => {
  try {
    const trip = await getShare(String(req.params.id));
    if (!trip) {
      res.status(404).json({ error: "這個分享連結不存在，或已經過期" });
      return;
    }
    res.json(trip);
  } catch (err) {
    next(err);
  }
});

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
app.use("/api/admin", adminLimiter, createAdminRouter({ onChange: () => { destCache.invalidate(); scheduleCatalogPublish(); } }));

app.use("/api/me", userLimiter, requireUser);

/** 會員狀態：等級與管理員角色（role 只用來決定後台顯示什麼，權限由後端檢查） */
async function accountOf(u: AuthUser, account: AccountInfo) {
  const role = await adminRole(u);
  return { ...account, isAdmin: role !== null, adminRole: role, tier: await tierOf(u) };
}

/** 取得會員的所有資料（第一次呼叫時建立會員文件） */
app.get("/api/me", async (_req, res, next) => {
  try {
    const u = userOf(res);
    const data = await loadUser(u);
    res.json({ user: u, ...data, account: await accountOf(u, data.account) });
  } catch (err) {
    next(err);
  }
});

/** 第一次登入：把瀏覽器中的訪客資料合併到雲端 */
app.post("/api/me/import", async (req, res, next) => {
  const parsed = ImportRequest.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues.slice(0, 5) });
  try {
    const u = userOf(res);
    const data = await importLocal(u, parsed.data);
    res.json({ user: u, ...data, account: await accountOf(u, data.account) });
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

/** 分享行程：建立短網址，回傳 { id }，前端組成 #/s/{id}。同樣的內容會得到同一個代碼 */
const shareLimiter = rateLimit({ windowMs: 60_000, max: 20 });
app.post("/api/me/shares", shareLimiter, async (req, res, next) => {
  const parsed = ShareRequest.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "行程資料格式錯誤", issues: parsed.error.issues.slice(0, 5) });
  try {
    const u = userOf(res);
    const [tier, policies, admin] = await Promise.all([tierOf(u), getPolicies(), isAdmin(u)]);
    if (!admin && !policies[tier].features.share) return denyFeature(res, "share", tier);
    res.status(201).json({ id: await createShare(u.uid, parsed.data) });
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

// 找不到的 API 一律回 JSON
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "找不到這個 API" });
});

// 統一錯誤處理
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  // 請求本身的問題（JSON 格式錯誤、內容太大）不是伺服器錯誤
  const status = (err as { status?: number }).status;
  if (status === 413) return res.status(413).json({ error: "傳送的資料太大" });
  if (status && status >= 400 && status < 500) return res.status(status).json({ error: "請求格式錯誤" });
  req.log.error({ err }, "Unhandled error");
  res.status(500).json({ error: "伺服器發生錯誤" });
});
