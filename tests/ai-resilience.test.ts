import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "@google/genai";
import { buildBm25, tokenize } from "../backend/keywordSearch.js";
import { BusyError, createLimiter } from "../backend/concurrency.js";
import { isTransient, withRetry } from "../backend/errors.js";

test("關鍵字檢索：中文二元組分詞，臺＝台", () => {
  assert.deepEqual(tokenize("臺北101"), ["台北", "101"]);
  assert.deepEqual(tokenize("京都賞楓"), ["京都", "都賞", "賞楓"]);
});

test("關鍵字檢索：BM25 依問題找出最相關的景點", () => {
  const items = [
    { name: "京都", text: "京都 寺廟 賞楓 清水寺 金閣寺 古都 秋天紅葉" },
    { name: "沖繩", text: "沖繩 海島 浮潛 沙灘 度假 夏天" },
    { name: "北海道", text: "北海道 滑雪 溫泉 冬天 雪景" },
  ];
  const index = buildBm25(items, (x) => x.text);
  const top = (q: string) => index.score(q).sort((a, b) => b.score - a.score)[0].item.name;
  assert.equal(top("秋天想去看紅葉和寺廟"), "京都");
  assert.equal(top("推薦可以浮潛的海島"), "沖繩");
  assert.equal(top("冬天泡溫泉"), "北海道");
  assert.ok(index.score("完全無關的字串qq").every((x) => x.score === 0));
});

test("AI 並行上限：超過上限排隊，排隊滿了回忙碌", async () => {
  const limiter = createLimiter({ max: 2, maxQueue: 1, waitMs: 1000 });
  const r1 = await limiter.acquire();
  const r2 = await limiter.acquire();
  const waiting = limiter.acquire(); // 第 3 個排隊
  await assert.rejects(limiter.acquire(), (e) => e instanceof BusyError && e.reason === "queue");
  assert.deepEqual(limiter.stats(), { active: 2, queued: 1, max: 2 });
  r1();
  const r3 = await waiting; // 有人釋放後輪到排隊的
  assert.deepEqual(limiter.stats(), { active: 2, queued: 0, max: 2 });
  r2(); r3(); r3(); // 重複釋放不會出錯
  assert.equal(limiter.stats().active, 0);
});

test("AI 並行上限：排隊太久逾時、記憶體過高直接拒絕", async () => {
  const slow = createLimiter({ max: 1, maxQueue: 5, waitMs: 30 });
  const r = await slow.acquire();
  await assert.rejects(slow.acquire(), (e) => e instanceof BusyError && e.reason === "timeout");
  r();
  const full = createLimiter({ max: 5, maxQueue: 5, waitMs: 30, memoryOk: () => false });
  await assert.rejects(full.acquire(), (e) => e instanceof BusyError && e.reason === "memory");
});

test("重試：只重試暫時性錯誤，次數有上限", async () => {
  const busy = new ApiError({ message: "busy", status: 503 });
  const bad = new ApiError({ message: "bad key", status: 403 });
  assert.equal(isTransient(new ApiError({ message: "quota", status: 429 })), true);
  assert.equal(isTransient(bad), false);

  let calls = 0;
  const value = await withRetry(async () => { if (++calls < 3) throw busy; return "ok"; }, { baseMs: 1 });
  assert.equal(value, "ok");
  assert.equal(calls, 3);

  calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw busy; }, { baseMs: 1, retries: 2 }));
  assert.equal(calls, 3, "最多 1 次＋2 次重試");

  calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw bad; }, { baseMs: 1 }));
  assert.equal(calls, 1, "金鑰錯誤不重試");
});
