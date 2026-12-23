import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { buildUserMessage } from "../backend/llm.js";
import { buildPrompt, replaceDay, type Plan } from "../backend/plan.js";
import { parseDestinations, retrievalQuery } from "../backend/rag.js";
import { closeGracefully, createDrain } from "../backend/shutdown.js";
import { createStaleCache } from "../backend/staleCache.js";

const places = [{ name: "京都", city: "京都府" }, { name: "沖繩", city: "沖繩縣" }, { name: "北海道（札幌・小樽）", city: "北海道" }];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("問答檢索：行程不干擾找其他目的地，問當地時才加上目的地", () => {
  const q = (text: string) => retrievalQuery(text, "京都", places);
  assert.equal(q("想看海島浮潛，推薦哪裡？"), "想看海島浮潛，推薦哪裡？");
  assert.equal(q("沖繩有什麼好玩的？"), "沖繩有什麼好玩的？");
  assert.equal(q("小樽的美食"), "小樽的美食", "名稱的其中一段也算");
  assert.equal(q("歐洲的冬天會很冷嗎"), "歐洲的冬天會很冷嗎");
  assert.equal(q("有什麼必吃的美食？"), "京都 有什麼必吃的美食？");
  assert.equal(q("附近哪裡可以泡溫泉？"), "京都 附近哪裡可以泡溫泉？");
  assert.equal(q("京都下雨怎麼辦"), "京都下雨怎麼辦");
  assert.equal(retrievalQuery("有什麼必吃的？"), "有什麼必吃的？", "沒有行程");
});

test("問答提示：行程和問題分開", () => {
  const msg = buildUserMessage("好玩嗎", [], { destination: "京都", outline: "Day 1 清水寺" });
  assert.match(msg, /<current_trip>\n目的地：京都\nDay 1 清水寺\n<\/current_trip>/);
  assert.match(msg, /使用者問題：好玩嗎$/);
  assert.doesNotMatch(buildUserMessage("好玩嗎", []), /current_trip/);
});

test("景點資料：格式錯誤的那一筆跳過，其他照常", () => {
  const ok = { name: "京都", country: "日本", city: "京都府", description: "古都" };
  const docs = [["a", ok], ["bad", { ...ok, months: [13] }], ["empty", undefined], ["b", { ...ok, distance: 0.2 }]] as const;
  const out = parseDestinations(docs.map(([id, d]) => ({ id, data: () => d as Record<string, unknown> | undefined })));
  assert.deepEqual(out.map((x) => x.data.id), ["a", "b"]);
  assert.equal(out[1].raw.distance, 0.2);
});

test("過期可用快取：失敗時沿用舊資料，invalidate 後重新載入", async () => {
  let t = 0, calls = 0, fail = false;
  const cache = createStaleCache({ ttlMs: 60, retryMs: 10, now: () => t, load: async () => { calls++; if (fail) throw new Error("down"); return calls; } });
  assert.deepEqual(await Promise.all([cache.get(), cache.get()]), [1, 1]);
  assert.equal(calls, 1, "同時請求只載入一次");
  t = 61; fail = true;
  assert.equal(await cache.get(), 1, "失敗時用舊資料");
  assert.equal(await cache.get(), 1);
  assert.equal(calls, 2, "短時間內不重試");
  t = 72; fail = false;
  assert.equal(await cache.get(), 3);
  cache.invalidate();
  assert.equal(await cache.get(), 4);

  const broken = createStaleCache({ ttlMs: 60, load: async () => { throw new Error("down"); } });
  await assert.rejects(broken.get(), /down/, "從來沒有成功過就回報錯誤");
});

test("過期可用快取：載入途中資料被修改，不會把舊結果當成最新", async () => {
  const gates: ((v: string) => void)[] = [];
  const cache = createStaleCache<string>({ ttlMs: 1000, load: () => new Promise((r) => gates.push(r)) });
  const first = cache.get();
  cache.invalidate();
  const second = cache.get();
  gates[1]("新"); gates[0]("舊");
  assert.deepEqual(await Promise.all([first, second]), ["舊", "新"]);
  assert.equal(await cache.get(), "新");
});

const act = (name: string, extra = {}) => ({ id: `id-${name}`, placeId: null, kind: "sight", time: "09:00", name, description: `${name}說明`, durationMinutes: 60, estimatedCost: 0, transport: null, transportMinutes: null, latitude: 35, longitude: 135, geoSource: "x", imageUrl: null, note: "我的筆記", ...extra });
const current = {
  destination: "京都", destinationId: null, duration: 3, travelers: 2, startDate: "2027-04-01", currency: "TWD", estimatedBudget: 9000, summary: "原本摘要", tips: ["提醒"],
  days: [{ day: 1, title: "一", activities: [act("清水寺")] }, { day: 2, title: "二", activities: [act("嵐山")] }, { day: 3, title: "三", activities: [act("金閣寺")] }],
} as Plan;

test("只重新規劃一天：其他天完全不變", () => {
  const next = replaceDay({ day: 2, title: "新的一天", activities: [{ name: "伏見稻荷大社", time: "10:00", latitude: 1, longitude: 2 }] }, current, 2, new Map())!;
  assert.deepEqual([next.days[0], next.days[2]], [current.days[0], current.days[2]]);
  assert.equal(next.days[1].day, 2);
  assert.equal(next.days[1].activities[0].name, "伏見稻荷大社");
  assert.equal(next.days[1].activities[0].latitude, null, "AI 給的座標不採用");
  assert.equal(next.summary, "原本摘要");
  assert.equal(replaceDay({ day: 2, title: "空的", activities: [] }, current, 2, new Map()), null);
  assert.equal(replaceDay(null, current, 2, new Map()), null);
});

test("只重新規劃一天：提示要求換掉原本的地點，也不和其他天重複", () => {
  const base = { request: "重新規劃 Day 2", instruction: "換景點", currentPlan: current };
  const one = buildPrompt({ ...base, regenerateDay: 2 }, []);
  assert.match(one, /Day 1：清水寺\nDay 3：金閣寺/);
  assert.match(one, /不要再安排）：\n嵐山\n/);
  assert.doesNotMatch(one, /嵐山說明|清水寺說明/);
  assert.match(buildPrompt(base, []), /清水寺說明/, "一般修改仍附上整份行程");
});

test("優雅關閉：等進行中的工作完成；太久就中止", async () => {
  const drain = createDrain();
  let settled = false;
  void drain.track(wait(40).then(() => { settled = true; }));
  assert.equal(await drain.drain(1000, 100), true);
  assert.equal(settled, true);
  assert.equal(drain.isDraining(), true);
  assert.equal(drain.signal.aborted, false);

  const slow = createDrain();
  let cleaned = false;
  void slow.track(new Promise<void>((r) => slow.signal.addEventListener("abort", () => { cleaned = true; r(); })));
  assert.equal(await slow.drain(20, 1000), true);
  assert.equal(cleaned, true, "中止後仍有時間結算");

  const stuck = createDrain();
  void stuck.track(new Promise(() => {}));
  assert.equal(await stuck.drain(10, 10), false, "卡住的工作不會讓關閉永遠等下去");
});

test("優雅關閉：進行中的串流收到完整回應，之後不接受新連線", async () => {
  const drain = createDrain();
  const server = http.createServer((_req, res) => {
    res.write("前半");
    void drain.track(wait(150).then(() => { res.end("後半"); }));
  });
  await new Promise<void>((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(url);
  const closing = closeGracefully(server, drain, { graceMs: 2000, abortMs: 100 });
  assert.equal(await res.text(), "前半後半");
  assert.equal(await closing, true);
  await assert.rejects(fetch(url));
});

test("Render 直接用 node 啟動（npm start 不會轉送 SIGTERM），內容和 package.json 的 start 相同", () => {
  const start = JSON.parse(readFileSync("package.json", "utf-8")).scripts.start;
  assert.equal(readFileSync("render.yaml", "utf-8").match(/^\s*startCommand: (.+)$/m)?.[1], start);
});
