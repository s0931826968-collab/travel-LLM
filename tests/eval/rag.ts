/**
 * RAG 檢索品質：Recall@K、命中率、MRR。
 *   npm run eval:rag                關鍵字檢索（離線，用 data/destinations.json）
 *   npm run eval:rag -- --vector    正式的向量檢索（讀取 Firestore，每題呼叫 1 次 Gemini Embedding）
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { config } from "../../backend/config.js";
import { buildKeywordIndex, rankKeyword, retrieve } from "../../backend/rag.js";
import { evaluate, type Case } from "./metrics.js";

const cases: Case[] = JSON.parse(readFileSync("tests/eval/cases.json", "utf-8"));
const vector = process.argv.includes("--vector");
const index = buildKeywordIndex(JSON.parse(readFileSync("data/destinations.json", "utf-8")));
const results: { q: string; expect: string[]; got: string[] }[] = [];
let degraded = 0;
// 一次 5 題，避免超過免費額度的每分鐘上限
for (let i = 0; i < cases.length; i += 5) {
  results.push(...await Promise.all(cases.slice(i, i + 5).map(async ({ q, expect }) => {
    if (!vector) return { q, expect, got: rankKeyword(index, q).map((d) => d.id) };
    const r = await retrieve(q);
    if (r.mode === "keyword") degraded++;
    return { q, expect, got: r.docs.map((d) => d.id) };
  })));
}
for (const r of results) if (r.expect.some((id) => !r.got.includes(id))) console.log(`△ ${r.q}\n   期望 ${r.expect.join("、")}｜得到 ${r.got.join("、")}`);
const m = evaluate(results);
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
console.log(`\n${vector ? "向量檢索" : "關鍵字檢索"}：${cases.length} 題，Recall@${config.ragTopK} ${pct(m.recall)}・命中率 ${pct(m.hit)}・MRR ${m.mrr.toFixed(3)}`);
if (degraded) console.log(`⚠️ 有 ${degraded} 題因 Embedding 失敗改用關鍵字檢索，這次的數字不能代表向量檢索`);
setTimeout(() => process.exit(degraded ? 1 : 0), 300);
