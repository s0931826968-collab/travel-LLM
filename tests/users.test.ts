import { test } from "node:test";
import assert from "node:assert/strict";
import { ProfileSchema, StateSchema, TripSchema, mergeState, tripsToUpload, type Trip, type UserState } from "../backend/users.js";

const empty: UserState = { favorites: [], lists: [], recent: [], prefs: null, compare: [] };
const trip = (id: string, updatedAt: number): Trip => ({ id, name: id, createdAt: 1, updatedAt, travelers: 2 }) as Trip;

test("合併收藏、清單、最近瀏覽：取聯集且不重複", () => {
  const cloud: UserState = { ...empty, favorites: ["a", "b"], lists: [{ id: "l1", name: "想去", ids: ["a"] }], recent: [{ id: "a", at: 5 }], prefs: { styles: ["food"] } };
  const local: UserState = { ...empty, favorites: ["b", "c"], lists: [{ id: "l1", name: "想去", ids: ["c"] }, { id: "l2", name: "明年", ids: [] }], recent: [{ id: "a", at: 9 }, { id: "c", at: 1 }], prefs: { styles: ["island"] } };
  const m = mergeState(cloud, local);
  assert.deepEqual(m.favorites, ["a", "b", "c"]);
  assert.deepEqual(m.lists.find((l) => l.id === "l1")?.ids, ["a", "c"]);
  assert.equal(m.lists.length, 2);
  assert.deepEqual(m.recent, [{ id: "a", at: 9 }, { id: "c", at: 1 }]);
  assert.deepEqual(m.prefs, { styles: ["food"] }, "偏好以雲端為主");
});

test("只上傳雲端沒有、或本機較新的行程", () => {
  const up = tripsToUpload([trip("t1", 10), trip("t2", 10)], [trip("t1", 5), trip("t2", 20), trip("t3", 1)]);
  assert.deepEqual(up.map((t) => t.id), ["t2", "t3"]);
});

test("資料驗證：拒絕不合法的 id 與過大的比較清單", () => {
  assert.equal(StateSchema.partial().safeParse({ favorites: ["ok-id", "bad id!"] }).success, false);
  assert.equal(StateSchema.partial().safeParse({ compare: ["a", "b", "c", "d"] }).success, false);
  assert.equal(TripSchema.safeParse({ id: "t1", name: "x", createdAt: 1, updatedAt: 1, travelers: 2, plan: null }).success, true);
  assert.equal(TripSchema.safeParse({ id: "../x", name: "x", createdAt: 1, updatedAt: 1, travelers: 2 }).success, false);
});

test("暱稱：去除前後空白、最多 30 字、可清除", () => {
  assert.equal(ProfileSchema.parse({ nickname: "  小明  " }).nickname, "小明");
  assert.equal(ProfileSchema.parse({ nickname: null }).nickname, null);
  assert.equal(ProfileSchema.safeParse({ nickname: "長".repeat(31) }).success, false);
  assert.equal(ProfileSchema.safeParse({}).success, false);
});
