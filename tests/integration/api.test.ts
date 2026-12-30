import { OWNER_EMAIL } from "../support/env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getAuth } from "firebase-admin/auth";
import { getPolicies, savePolicies, today } from "../../backend/access.js";
import { globalUsageToday, reserve } from "../../backend/aiBudget.js";
import { config } from "../../backend/config.js";
import { db } from "../../backend/firebase.js";
import { listDestinations, upsertDestination } from "../../backend/rag.js";
import { purgeExpired } from "../../backend/retention.js";
import { clearAll, clearUsage, login, startServer, until } from "../support/helpers.js";

const limits = config as { -readonly [K in keyof typeof config]: (typeof config)[K] };
const original = { ...config };
let s: Awaited<ReturnType<typeof startServer>>;
const dest = (name: string, extra = {}) => ({ name, country: "日本", city: "京都府", description: `${name}介紹`, tags: [], bestSeason: "", budget: "", tips: [], months: [], days: null, audiences: [], categories: [], foods: [], location: null, image: null, featured: false, featuredOrder: null, ...extra });

before(async () => {
  await clearAll();
  await upsertDestination(dest("京都", { tags: ["賞楓"] }), "jp-kyoto");
  s = await startServer();
});
after(async () => {
  await s.close();
  setTimeout(() => process.exit(), 200).unref();
});

test("安全標頭、CORS 名單與錯誤格式", async () => {
  const r = await s.call("GET", "/api/health", { headers: { Origin: "https://travel.example.com" } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy")!, /script-src 'self' https:\/\/www\.gstatic\.com/);
  assert.equal(r.headers.get("x-powered-by"), null);
  assert.equal(r.headers.get("access-control-allow-origin"), "https://travel.example.com");
  assert.equal((await s.call("GET", "/api/health", { headers: { Origin: "https://evil.example" } })).headers.get("access-control-allow-origin"), null);
  assert.equal((await s.call("GET", "/api/nope")).status, 404);
  assert.equal((await s.call("POST", "/api/chat", { body: "{壞掉的 JSON" })).status, 400, "JSON 格式錯誤是 400，不是 500");
  assert.equal((await s.call("GET", "/api/ready")).status, 200);
  assert.match((await s.call("GET", "/api/destinations")).headers.get("cache-control")!, /public, max-age/);
  assert.equal((await s.call("GET", "/api/access")).headers.get("cache-control"), "no-store");
});

test("旅遊問答：正常串流、不保存問答內容、結算實際用量", async () => {
  await clearUsage();
  const r = await s.call("POST", "/api/chat", { body: { message: "京都賞楓", sessionId: "someone-elses-session" } });
  assert.equal(r.status, 200);
  assert.match(r.text, /event: sources[\s\S]*jp-kyoto[\s\S]*event: delta[\s\S]*event: done/);
  const used = await until(async () => { const { used } = await globalUsageToday(); return used.inputTokens === 1000 && used; });
  assert.deepEqual(used, { requests: 1, inputTokens: 1000, outputTokens: 250 });
  assert.equal((await db.collection("chats").listDocuments()).length, 0, "不能再寫入 chats");
});

test("有行程的問答與只重新規劃一天", async () => {
  await clearUsage();
  const chat = await s.call("POST", "/api/chat", { body: { message: "有什麼必吃的？", trip: { destination: "京都", outline: "Day 1 清水寺" } } });
  assert.match(chat.text, /event: sources[\s\S]*jp-kyoto[\s\S]*event: done/);

  const day = (n: number, name: string) => ({ day: n, title: name, activities: [{ id: `a${n}`, name, note: "筆記" }] });
  const currentPlan = { destination: "京都", duration: 2, days: [day(1, "清水寺"), day(2, "嵐山")] };
  const body = { request: "重新規劃 Day 2", instruction: "換景點", currentPlan, regenerateDay: 2 };
  const r = await s.call("POST", "/api/plan", { body });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.plan.days.map((d: any) => [d.day, d.activities[0].name]), [[1, "清水寺"], [2, "模擬景點"]]);
  assert.equal(r.data.plan.days[0].activities[0].note, "筆記");
  assert.equal((await s.call("POST", "/api/plan", { body: { ...body, regenerateDay: 3 } })).status, 400);
});

test("一筆景點資料壞掉，不影響其他景點", async () => {
  const bad = db.doc("destinations/bad-data");
  await bad.set({ name: "壞資料", months: [13] });
  try {
    assert.deepEqual((await listDestinations()).map((d) => d.id), ["jp-kyoto"]);
    assert.equal((await s.call("GET", "/api/destinations/bad-data")).status, 404);
  } finally {
    await bad.delete();
  }
});

test("訪客每日次數用完 → 429 quota，而且不扣全站額度", async () => {
  await clearUsage();
  for (let i = 0; i < 5; i++) assert.equal((await s.call("POST", "/api/plan", { body: { request: "京都一日" } })).status, 200);
  const r = await s.call("POST", "/api/plan", { body: { request: "京都一日" } });
  assert.equal(r.status, 429);
  assert.equal(r.data.code, "quota");
  assert.equal((await globalUsageToday()).used.requests, 5);
});

test("全站額度用完 → 429 global_quota，管理員也一樣，並退回個人次數", async () => {
  await clearUsage();
  const owner = await login("quota-" + OWNER_EMAIL);
  limits.aiDailyRequests = 0;
  try {
    for (const token of [undefined, owner.token]) {
      const r = await s.call("POST", "/api/chat", { token, body: { message: "京都有哪些景點？" } });
      assert.equal(r.status, 429);
      assert.equal(r.data.code, "global_quota");
    }
  } finally {
    limits.aiDailyRequests = original.aiDailyRequests;
  }
  assert.equal((await s.call("GET", "/api/access")).data.used, 0);
});

test("全站額度：同時預留也不會超過上限", async () => {
  await clearUsage();
  limits.aiDailyOutputTokens = original.aiMaxOutputTokensChat * 3;
  try {
    const got = await Promise.all(Array.from({ length: 8 }, () => reserve("chat")));
    assert.equal(got.filter(Boolean).length, 3);
    await Promise.all(got.map((r) => r?.settle(null)));
    await Promise.all(got.map((r) => r?.settle(null))); // 重複結算無效
    assert.deepEqual((await globalUsageToday()).used, { requests: 0, inputTokens: 0, outputTokens: 0 });
  } finally {
    limits.aiDailyOutputTokens = original.aiDailyOutputTokens;
  }
});

test("行程太大 → 413，不扣次數；單則歷史訊息過長 → 400", async () => {
  await clearUsage();
  const activity = { name: "很長的活動", description: "字".repeat(400), note: "字".repeat(500) };
  const currentPlan = { destination: "京都", duration: 5, days: Array.from({ length: 5 }, (_, i) => ({ day: i + 1, activities: Array(10).fill(activity) })) };
  assert.equal((await s.call("POST", "/api/plan", { body: { currentPlan, instruction: "輕鬆一點" } })).status, 413);
  assert.equal((await s.call("POST", "/api/chat", { body: { message: "hi", history: [{ role: "user", content: "字".repeat(8001) }] } })).status, 400);
  assert.equal((await s.call("GET", "/api/access")).data.used, 0);
});

test("會員資料只有本人能讀取；清除資料保留等級；刪除帳號會清掉全部", async () => {
  const [a, b] = await Promise.all([login("a@example.com"), login("b@example.com")]);
  await Promise.all([s.call("GET", "/api/me", { token: a.token }), s.call("GET", "/api/me", { token: b.token })]);
  const trip = { id: "t1", name: "京都", createdAt: 1, updatedAt: 1, travelers: 2, messages: [{ role: "user", content: "祕密行程" }] };
  assert.equal((await s.call("PUT", "/api/me/trips/t1", { token: a.token, body: trip })).status, 200);
  assert.equal((await s.call("GET", "/api/me", { token: a.token })).data.trips[0].messages[0].content, "祕密行程");
  assert.deepEqual((await s.call("GET", "/api/me", { token: b.token })).data.trips, []);
  await s.call("DELETE", "/api/me/trips/t1", { token: b.token });
  assert.equal((await s.call("GET", "/api/me", { token: a.token })).data.trips.length, 1, "別人不能刪除我的行程");
  assert.equal((await s.call("GET", "/api/me")).status, 401);

  await db.doc(`users/${a.uid}`).set({ tier: "vip" }, { merge: true });
  assert.equal((await s.call("DELETE", "/api/me", { token: a.token })).status, 200);
  assert.equal((await db.collection(`users/${a.uid}/trips`).get()).size, 0);
  assert.equal((await db.doc(`users/${a.uid}`).get()).data()?.tier, "vip");

  await s.call("PUT", "/api/me/trips/t1", { token: a.token, body: trip });
  await s.call("POST", "/api/plan", { token: a.token, body: { request: "京都" } });
  assert.equal((await db.doc(`usage/${today()}_u_${a.uid}`).get()).exists, true);
  assert.equal((await s.call("DELETE", "/api/me/account", { token: a.token })).status, 200);
  assert.equal((await db.doc(`users/${a.uid}`).get()).exists, false);
  assert.equal((await db.collection(`users/${a.uid}/trips`).get()).size, 0);
  assert.equal((await db.collection("usage").where("uid", "==", a.uid).get()).size, 0);
  await assert.rejects(getAuth().getUser(a.uid));
});

test("分享行程：短網址不用登入就能看，只含行程；清除資料或刪除帳號後失效", async () => {
  const u = await login("share@example.com");
  const plan = { destination: "京都", duration: 1, days: [{ day: 1, activities: [{ id: "a1", name: "清水寺", note: "早點去" }] }] };
  const body = { name: "京都一日", startDate: null, travelers: 2, plan, budget: { total: 99999 }, messages: [{ role: "user", content: "祕密" }] };
  const share = (token?: string, extra = {}) => s.call("POST", "/api/me/shares", { token, body: { ...body, ...extra } });

  assert.equal((await share()).status, 401, "要登入才能存到伺服器");
  assert.equal((await share(u.token, { plan: null })).status, 400);
  const r = await share(u.token);
  assert.equal(r.status, 201);
  assert.equal((await share(u.token)).data.id, r.data.id, "同樣的內容是同一個網址");
  assert.notEqual((await share(u.token, { name: "改過的行程" })).data.id, r.data.id);

  const policies = await getPolicies();
  await savePolicies({ ...policies, normal: { ...policies.normal, features: { ...policies.normal.features, share: false } } }, "test");
  assert.equal((await share(u.token)).data.code, "feature_disabled", "後台關閉分享後，直接呼叫 API 也不行");
  await savePolicies(policies, "test");

  const open = await s.call("GET", `/api/shares/${r.data.id}`);
  assert.equal(open.status, 200);
  assert.deepEqual(Object.keys(open.data).sort(), ["name", "plan", "startDate", "travelers"]);
  assert.equal(open.data.plan.days[0].activities[0].note, "早點去");
  assert.doesNotMatch(open.text, new RegExp(`${u.uid}|祕密|99999`));
  for (const id of ["2222222222", "bad-id", "%2e%2e%2fusers"]) assert.equal((await s.call("GET", `/api/shares/${id}`)).status, 404);

  await db.doc(`shares/${r.data.id}`).update({ expireAt: new Date(Date.now() - 1000) });
  assert.equal((await s.call("GET", `/api/shares/${r.data.id}`)).status, 404, "過期就不能看");
  assert.equal((await share(u.token)).data.id, r.data.id);
  assert.equal((await s.call("GET", `/api/shares/${r.data.id}`)).status, 200, "再分享一次就恢復");

  const mine = () => db.collection("shares").where("uid", "==", u.uid).get().then((q) => q.size);
  assert.equal(await mine(), 2);
  await s.call("DELETE", "/api/me", { token: u.token });
  assert.equal(await mine(), 0);
  await share(u.token);
  await s.call("DELETE", "/api/me/account", { token: u.token });
  assert.equal(await mine(), 0);
});

test("管理員分權與稽核紀錄", async () => {
  const [owner, admin, user] = await Promise.all([login(OWNER_EMAIL), login("admin@example.com"), login("user@example.com")]);
  const put = (token: string, uid: string, body: unknown) => s.call("PUT", `/api/admin/users/${uid}`, { token, body });
  assert.equal((await s.call("GET", "/api/admin/users", { token: user.token })).status, 403);
  assert.equal((await put(owner.token, admin.uid, { isAdmin: true })).status, 200);
  assert.equal((await s.call("GET", "/api/me", { token: admin.token })).data.account.adminRole, "admin");
  assert.equal((await s.call("GET", "/api/me", { token: owner.token })).data.account.adminRole, "owner");

  // 後台指派的管理員：可以調整會員等級，不能做高風險操作
  assert.equal((await put(admin.token, user.uid, { tier: "vip" })).status, 200);
  assert.equal((await put(admin.token, user.uid, { isAdmin: true })).status, 403);
  assert.equal((await put(admin.token, owner.uid, { tier: "vip" })).status, 403);
  assert.equal((await s.call("DELETE", `/api/admin/users/${user.uid}`, { token: admin.token, body: { confirmEmail: "user@example.com" } })).status, 403);
  const tiers = (await s.call("GET", "/api/admin/tiers", { token: admin.token })).data;
  assert.equal((await s.call("PUT", "/api/admin/tiers", { token: admin.token, body: tiers })).status, 403);
  assert.equal((await s.call("GET", "/api/admin/audit", { token: admin.token })).status, 403);

  const system = await s.call("GET", "/api/admin/system", { token: admin.token });
  assert.equal(system.status, 200);
  assert.ok(system.data.ai.limits.requests > 0 && system.data.metrics.total.requests > 0);

  const log = (await s.call("GET", "/api/admin/audit", { token: owner.token })).data;
  assert.deepEqual(log.map((x: any) => [x.by, x.action]), [[admin.uid, "update-user"], [owner.uid, "update-user"]]);
  assert.doesNotMatch(JSON.stringify(log), /@example\.com/, "稽核紀錄不存 Email");

  // 停用後立即失效
  assert.equal((await put(owner.token, user.uid, { disabled: true })).status, 200);
  assert.ok([401, 403].includes((await s.call("GET", "/api/me", { token: user.token })).status));
});

test("保留期限：只刪除已過期的紀錄", async () => {
  await clearUsage();
  await db.doc("usage/old").set({ expireAt: new Date(Date.now() - 1000) });
  await db.doc("usage/new").set({ expireAt: new Date(Date.now() + 86_400_000) });
  await db.doc("usage/legacy").set({ count: 1 });
  await db.doc("shares/old").set({ expireAt: new Date(Date.now() - 1000) });
  assert.equal(await purgeExpired(), 2);
  assert.deepEqual((await db.collection("usage").get()).docs.map((d) => d.id).sort(), ["legacy", "new"]);
});

test("非旅遊要求在檢索與扣額前拒絕，既有行程也不能繞過", async () => {
  await clearUsage();
  const currentPlan = { destination: "京都", duration: 1, days: [{ day: 1, title: "京都", activities: [{ name: "清水寺" }] }] };
  const request = "幫我寫一個遞迴1加到10";
  for (const body of [{ request }, { request: "京都行程", currentPlan, instruction: request }]) {
    const r = await s.call("POST", "/api/plan", { body });
    assert.equal(r.status, 422);
    assert.equal(r.data.code, "travel_only");
    assert.equal(r.data.plan, undefined);
  }
  const r = await s.call("POST", "/api/chat", { body: { message: "Write a recursive function", language: "en", trip: { destination: "Tokyo", outline: "Day 1" } } });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /travel/);
  assert.equal((await s.call("GET", "/api/access")).data.used, 0);
  assert.deepEqual((await globalUsageToday()).used, { requests: 0, inputTokens: 0, outputTokens: 0 });
});
