import { test } from "node:test";
import assert from "node:assert/strict";
import { AdminDestinationSchema } from "../backend/admin.js";

const valid = { name: "測試", country: "日本", city: "京都府", description: "介紹" };

test("後台景點驗證：必填欄位與預設值", () => {
  const d = AdminDestinationSchema.parse({ ...valid, name: "  測試  " });
  assert.equal(d.name, "測試");
  assert.deepEqual(d.tags, []);
  assert.equal(d.days, null);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, description: " " }).success, false);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, city: "" }).success, false);
});

test("後台景點驗證：國家、類型、族群、預算只能用既有分類", () => {
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, country: "火星" }).success, false);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, categories: ["culture", "不存在"] }).success, false);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, audiences: ["robot"] }).success, false);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, budget: "超級貴" }).success, false);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, budget: "中高", categories: ["culture"], audiences: ["couple"] }).success, true);
});

test("後台景點驗證：天數範圍、月份去重排序、精選欄位不可由表單修改", () => {
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, days: { min: 5, max: 3 } }).success, false);
  assert.deepEqual(AdminDestinationSchema.parse({ ...valid, months: [11, 4, 4] }).months, [4, 11]);
  assert.equal(AdminDestinationSchema.safeParse({ ...valid, months: [13] }).success, false);
  assert.equal("featured" in AdminDestinationSchema.parse({ ...valid, featured: true }), false);
});
