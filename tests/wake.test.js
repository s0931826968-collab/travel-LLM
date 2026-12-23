import { test } from "node:test";
import assert from "node:assert/strict";
import { createWaker } from "../frontend/js/core/wake.js";

/** 假時鐘：sleep 只會把時間往前推，測試不用真的等 */
function setup(results, opts = {}) {
  let t = 0, pings = 0;
  const done = [];
  const waker = createWaker({
    ping: async () => { const r = results[Math.min(pings++, results.length - 1)]; if (r instanceof Error) throw r; return r; },
    now: () => t, sleep: async (ms) => { t += ms; }, onDone: (ok) => done.push(ok), ...opts,
  });
  return { waker, done, pings: () => pings, advance: (ms) => { t += ms; } };
}

test("喚醒：502 與連線失敗會重試，同時的請求共用一次喚醒", async () => {
  const s = setup([false, new TypeError("Failed to fetch"), true]);
  await Promise.all([s.waker.ready(), s.waker.ready(), s.waker.ready()]);
  assert.equal(s.pings(), 3);
  assert.deepEqual(s.done, [true]);
});

test("喚醒：醒著時不多送請求，閒置 10 分鐘後才重新確認", async () => {
  const s = setup([true], { awake: true });
  await s.waker.ready();
  assert.equal(s.pings(), 0);
  s.advance(9 * 60_000);
  s.waker.touch();
  s.advance(9 * 60_000);
  await s.waker.ready();
  assert.equal(s.pings(), 0);
  s.advance(2 * 60_000);
  await s.waker.ready();
  assert.equal(s.pings(), 1);
});

test("喚醒：一直失敗會放棄並回報，下次可以再試", async () => {
  const s = setup([false]);
  await assert.rejects(s.waker.ready(), /暫時無法連線/);
  const first = s.pings();
  await assert.rejects(s.waker.ready(), /暫時無法連線/);
  assert.ok(s.pings() > first);
  assert.deepEqual(s.done, [false, false]);
});

test("喚醒：等待中按停止會立即結束", async () => {
  const s = setup([false], { sleep: () => new Promise((r) => setTimeout(r, 5)), giveUpMs: -1, ping: () => new Promise((r) => setTimeout(() => r(true), 50)) });
  const c = new AbortController();
  const p = s.waker.ready(c.signal);
  c.abort();
  await assert.rejects(p, { name: "AbortError" });
});
