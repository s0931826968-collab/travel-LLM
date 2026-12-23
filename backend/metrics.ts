/**
 * 監控指標（記憶體內，重新啟動後歸零）：請求數、錯誤率、延遲、AI 用量與降級次數。
 * 後台「系統狀態」顯示；5 分鐘內伺服器錯誤過多時送出告警。
 */
import type { NextFunction, Request, Response } from "express";
import { notify } from "./alerts.js";

const WINDOW_MS = 5 * 60_000;
const MAX_SAMPLES = 2000;
let samples: { at: number; ms: number; status: number }[] = [];
const total = { requests: 0, clientErrors: 0, serverErrors: 0 };
const counters = { aiOk: 0, aiFailed: 0, aiBusy: 0, aiQuota: 0, aiGlobalQuota: 0, retrievalFallback: 0, inputTokens: 0, outputTokens: 0 };

export function count(name: keyof typeof counters, n = 1) {
  counters[name] += n;
}

/** 錯誤率告警門檻：5 分鐘內至少 5 次 5xx，且佔 10% 以上（503 忙碌與維護模式不算） */
export function shouldAlert(list: { status: number }[]) {
  const errors = list.filter((s) => s.status >= 500 && s.status !== 503).length;
  return errors >= 5 && errors / list.length >= 0.1;
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith("/api/") || req.path === "/api/health") return next();
  const start = Date.now();
  res.on("finish", () => {
    const now = Date.now();
    total.requests++;
    if (res.statusCode >= 500) total.serverErrors++;
    else if (res.statusCode >= 400) total.clientErrors++;
    samples.push({ at: now, ms: now - start, status: res.statusCode });
    if (samples.length > MAX_SAMPLES) samples = samples.slice(-MAX_SAMPLES / 2);
    if (res.statusCode >= 500 && shouldAlert(samples.filter((s) => now - s.at < WINDOW_MS))) {
      notify("http-5xx", "🔥 最近 5 分鐘伺服器錯誤偏多，請查看 Render Logs。");
    }
  });
  next();
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

export function metricsSnapshot() {
  const recent = samples.filter((s) => Date.now() - s.at < WINDOW_MS);
  const ms = recent.map((s) => s.ms);
  return {
    total: { ...total },
    last5min: { requests: recent.length, serverErrors: recent.filter((s) => s.status >= 500).length, p50: percentile(ms, 50), p95: percentile(ms, 95) },
    ai: { ...counters },
  };
}
