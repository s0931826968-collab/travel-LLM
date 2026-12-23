import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildKeywordIndex, rankKeyword } from "../backend/rag.js";
import { evaluate, unknownNames, type Case } from "./eval/metrics.js";

const cases: Case[] = JSON.parse(readFileSync("tests/eval/cases.json", "utf-8"));
const data = JSON.parse(readFileSync("data/destinations.json", "utf-8"));

test("評測題庫的答案都存在於景點資料", () => {
  const ids = new Set(data.map((d: { id: string }) => d.id));
  for (const c of cases) for (const id of c.expect) assert.ok(ids.has(id), `${c.q}：${id}`);
});

test("RAG 迴歸：關鍵字檢索的 Recall@4 與命中率不能低於門檻", () => {
  const index = buildKeywordIndex(data);
  const m = evaluate(cases.map((c) => ({ expect: c.expect, got: rankKeyword(index, c.q, 4).map((d) => d.id) })));
  assert.ok(m.recall >= 0.85, `Recall@4 = ${m.recall.toFixed(3)}`);
  assert.ok(m.hit >= 0.9, `命中率 = ${m.hit.toFixed(3)}`);
});

test("指標計算與引用幻覺偵測", () => {
  assert.deepEqual(evaluate([{ expect: ["a", "b"], got: ["x", "a"] }]), { recall: 0.5, hit: 1, mrr: 0.5 });
  assert.deepEqual(unknownNames("推薦【京都】和【小樽】，還有【亞特蘭提斯】", ["京都", "北海道（札幌・小樽）"]), ["亞特蘭提斯"]);
});
