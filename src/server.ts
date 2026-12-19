import { randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { FieldValue } from "firebase-admin/firestore";
import { pinoHttp } from "pino-http";
import { z } from "zod";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import { ApiError, streamAnswer } from "./llm.js";
import { logger } from "./logger.js";
import { DestinationSchema, listDestinations, retrieve, upsertDestination } from "./rag.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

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

app.use(express.static("public"));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: config.geminiModel });
});

app.get("/api/destinations", async (_req, res, next) => {
  try {
    res.json(await listDestinations());
  } catch (err) {
    next(err);
  }
});

app.post("/api/destinations", async (req, res, next) => {
  try {
    const parsed = DestinationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues });
      return;
    }
    const id = await upsertDestination(parsed.data);
    res.status(201).json({ id });
  } catch (err) {
    next(err);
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
app.post("/api/chat", async (req, res) => {
  const parsed = ChatRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "資料格式錯誤", issues: parsed.error.issues });
    return;
  }
  const { message, history } = parsed.data;
  const sessionId = parsed.data.sessionId ?? randomUUID();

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
    const docs = await retrieve(message);
    send("sources", {
      sessionId,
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
    let msg = "伺服器發生錯誤，請稍後再試。";
    if (err instanceof Error && err.name === "TimeoutError") msg = "AI 回應逾時，請再試一次。";
    else if (err instanceof ApiError) {
      if (err.status === 400 || err.status === 401 || err.status === 403)
        msg = "Gemini API 驗證失敗或請求無效，請檢查 GEMINI_API_KEY 與 GEMINI_MODEL。";
      else if (err.status === 404) msg = "找不到指定的 Gemini 模型，請檢查 GEMINI_MODEL（可執行 npm run models 查詢）。";
      else if (err.status === 429) msg = "請求太頻繁或超過免費額度，請稍後再試。";
      else msg = `Gemini API 錯誤 (${err.status})`;
    }
    send("error", { error: msg });
  } finally {
    res.end();
  }
});

// 統一錯誤處理
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  req.log.error({ err }, "Unhandled error");
  res.status(500).json({ error: "伺服器發生錯誤" });
});

app.listen(config.port, () => {
  logger.info(`🌏 Travel RAG server running at http://localhost:${config.port}`);
});

process.on("unhandledRejection", (reason) => logger.error({ reason }, "Unhandled rejection"));
