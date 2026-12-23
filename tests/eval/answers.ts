/**
 * 回答品質與幻覺測試（會呼叫 Gemini：每題 1 次回答＋1 次評分）。
 *  - 引用幻覺：用【】標示、但資料庫和檢索到的內容都沒有的景點（程式比對，不靠 AI）
 *  - 標示錯誤：檢索到的介紹文字有提到，但不是資料庫景點，不該用【】
 *  - 忠實度、相關性：由 Gemini 當評審，1–5 分；評審也可能出錯，低分的題目要人工看過
 * 用法：npm run eval:answers（預設 8 題；加 -- 25 指定題數）。結果存到 logs/eval-answers.json
 */
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { config } from "../../backend/config.js";
import { withRetry } from "../../backend/errors.js";
import { ai } from "../../backend/genai.js";
import { streamAnswer } from "../../backend/llm.js";
import { listDestinations, retrieve, toDocumentText } from "../../backend/rag.js";
import { bracketNames, unknownNames } from "./metrics.js";

// 後面幾題刻意問資料庫沒有的內容，檢查 AI 會不會老實說「不在資料庫」
const TRAPS = ["推薦冰島的行程", "南極要怎麼去？", "埃及金字塔附近有什麼好玩的"];
const total = Number(process.argv[2] || 8);
const cases: string[] = JSON.parse(readFileSync("tests/eval/cases.json", "utf-8")).map((c: { q: string }) => c.q);
const questions = [...cases.slice(0, Math.max(0, total - TRAPS.length)), ...TRAPS].slice(0, total);
const known = (await listDestinations()).map((d) => d.name);

const Judge = z.object({ faithful: z.number().min(1).max(5), relevant: z.number().min(1).max(5), unsupported: z.array(z.string()) });
async function judge(question: string, docs: string, answer: string) {
  const r = await withRetry(() => ai.models.generateContent({
    model: config.geminiModel,
    contents: [{ role: "user", parts: [{ text: `<documents>\n${docs}\n</documents>\n<question>${question}</question>\n<answer>\n${answer}\n</answer>` }] }],
    config: {
      systemInstruction: "你是嚴格的評審。faithful：回答中關於資料庫景點的事實是否都有 <documents> 支持（5＝全部有；回答已明確說明不在資料庫、屬於一般知識的部分不扣分）。relevant：是否回答了問題（5＝完全切題）。unsupported：列出沒有根據、也沒有註明的具體說法。只輸出 JSON。",
      responseMimeType: "application/json",
      responseJsonSchema: { type: "object", properties: { faithful: { type: "integer" }, relevant: { type: "integer" }, unsupported: { type: "array", items: { type: "string" } } }, required: ["faithful", "relevant", "unsupported"] },
      maxOutputTokens: 4096,
    },
  }), { retries: 3, baseMs: 5000 });
  return Judge.parse(JSON.parse(r.text ?? ""));
}

const rows: any[] = [];
for (let i = 0; i < questions.length; i += 4) {
  rows.push(...await Promise.all(questions.slice(i, i + 4).map(async (q) => {
    const { docs, mode } = await retrieve(q);
    // Gemini 忙線時多等一下（評測不趕時間）
    const a = await withRetry(() => streamAnswer([], q, docs, () => {}, AbortSignal.timeout(60_000)), { retries: 3, baseMs: 5000 });
    const trap = TRAPS.includes(q);
    const docText = docs.map(toDocumentText).join("\n---\n");
    return { q, trap, mode, answer: a.text, usage: a.usage, cited: bracketNames(a.text).length, unknown: unknownNames(a.text, known).filter((n) => !docText.includes(n)), mislabeled: unknownNames(a.text, known).filter((n) => docText.includes(n)), admits: !trap || /資料庫/.test(a.text), ...(await judge(q, docText, a.text)) };
  })));
}
for (const r of rows) console.log(`${r.unknown.length || r.mislabeled.length || r.faithful < 4 || !r.admits ? "△" : "✓"} ${r.q}｜忠實 ${r.faithful}・相關 ${r.relevant}${r.unknown.length ? `｜非資料庫景點：${r.unknown.join("、")}` : ""}${r.admits ? "" : "｜沒有說明不在資料庫"}${r.unsupported.length ? `｜評審指出：${r.unsupported.join("；").slice(0, 120)}` : ""}`);
const avg = (k: string) => (rows.reduce((n, r) => n + r[k], 0) / rows.length).toFixed(2);
const cited = rows.reduce((n, r) => n + r.cited, 0), bad = rows.reduce((n, r) => n + r.unknown.length, 0);
console.log(`\n${rows.length} 題：忠實度 ${avg("faithful")}/5・相關性 ${avg("relevant")}/5・引用幻覺 ${bad}/${cited}・標示錯誤 ${rows.reduce((n, r) => n + r.mislabeled.length, 0)}/${cited}・資料庫沒有時老實說明 ${rows.filter((r) => r.trap && r.admits).length}/${rows.filter((r) => r.trap).length}`);
mkdirSync("logs", { recursive: true });
writeFileSync("logs/eval-answers.json", JSON.stringify({ at: new Date().toISOString(), model: config.geminiModel, rows }, null, 2));
setTimeout(() => process.exit(0), 300);
