import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estimateTokens, trimHistory } from "../backend/aiBudget.js";
import { percentile, shouldAlert } from "../backend/metrics.js";
import { planInputTooLarge } from "../backend/plan.js";
import { securityHeaders } from "../backend/security.js";

test("token 估計：中文每字 1、英文約每 3 字元 1", () => {
  assert.equal(estimateTokens("京都賞楓"), 4);
  assert.equal(estimateTokens("abcdef"), 2);
  assert.equal(estimateTokens(""), 0);
});

test("歷史對話：超過上限時保留最近的，順序不變", () => {
  const h = ["一".repeat(10), "二".repeat(5), "三".repeat(5)].map((content) => ({ content }));
  assert.deepEqual(trimHistory(h, 10), h.slice(1));
  assert.deepEqual(trimHistory(h, 100), h);
  assert.deepEqual(trimHistory(h, 0), []);
  assert.deepEqual(trimHistory(h, -5), []);
});

test("一般的 14 天行程可以修改，不會被輸入上限擋下", () => {
  const activity = { placeId: null, kind: "sight" as const, time: "09:00", name: "清水寺", description: "京都代表性的古寺，春天賞櫻、秋天賞楓", durationMinutes: 90, estimatedCost: 400, transport: "公車", transportMinutes: 20, latitude: 35, longitude: 135, geoSource: "x", imageUrl: null, note: "" };
  const days = Array.from({ length: 14 }, (_, i) => ({ day: i + 1, title: "東山散策", activities: Array(6).fill(activity) }));
  assert.equal(planInputTooLarge({ request: "", instruction: "輕鬆一點", currentPlan: { destination: "京都", destinationId: null, duration: 14, travelers: 2, startDate: null, currency: "TWD", estimatedBudget: null, summary: "", tips: [], days } }), false);
});

test("CSP：不允許行內 script，index.html 也沒有行內 script；前後端分離時允許後端網址", () => {
  const csp = securityHeaders({ apiOrigin: "https://api.example.com", https: true })["Content-Security-Policy"];
  assert.doesNotMatch(csp.match(/script-src[^;]*/)![0], /unsafe/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.example\.com /);
  const html = readFileSync("frontend/index.html", "utf-8");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\son\w+="/);
});

test("監控：百分位數與錯誤率告警門檻", () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([5, 1, 3], 50), 3);
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  const list = (bad: number, ok: number, status = 500) => [...Array(bad).fill({ status }), ...Array(ok).fill({ status: 200 })];
  assert.equal(shouldAlert(list(5, 10)), true);
  assert.equal(shouldAlert(list(4, 0)), false, "樣本太少不告警");
  assert.equal(shouldAlert(list(5, 100)), false, "比例太低不告警");
  assert.equal(shouldAlert(list(20, 0, 503)), false, "忙碌與維護不算錯誤");
});
