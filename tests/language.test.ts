import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatRequest, PlanRequestSchema } from "../backend/requests.js";

test("AI requests accept optional English or Traditional Chinese, rejecting other locales", () => {
  for (const language of ["en", "zh-TW"]) {
    assert.equal(ChatRequest.parse({ message: "Hello", language }).language, language);
    assert.equal(PlanRequestSchema.parse({ request: "Tokyo", language }).language, language);
  }
  assert.equal(ChatRequest.parse({ message: "你好" }).language, undefined);
  assert.equal(PlanRequestSchema.parse({ request: "東京" }).language, undefined);
  assert.equal(ChatRequest.safeParse({ message: "hello", language: "fr" }).success, false);
  assert.equal(PlanRequestSchema.safeParse({ request: "Tokyo", language: "fr" }).success, false);
});
