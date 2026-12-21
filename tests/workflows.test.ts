import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const DIR = ".github/workflows";
const files = readdirSync(DIR).map((f) => ({ f, text: readFileSync(`${DIR}/${f}`, "utf-8").replace(/\r/g, "") }));

/** 取出所有 run: 的內容（單行與多行區塊） */
function runBlocks(text: string): string[] {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) continue;
    if (!/^[|>]/.test(m[2])) { out.push(m[2]); continue; }
    const block: string[] = [];
    while (i + 1 < lines.length && (!lines[i + 1].trim() || lines[i + 1].search(/\S/) > m[1].length)) block.push(lines[++i]);
    out.push(block.join("\n"));
  }
  return out;
}

test("workflow：run 裡不能直接插入 ${{ }}（避免 script injection）", () => {
  for (const { f, text } of files) {
    const blocks = runBlocks(text);
    assert.ok(blocks.length || f === "security.yml", `${f} 應該有 run`);
    for (const b of blocks) assert.doesNotMatch(b, /\$\{\{/, `${f} 的 run 要改用 env 傳值`);
  }
  assert.match(runBlocks("steps:\n  - run: |\n      echo ${{ inputs.x }}\n")[0], /inputs\.x/, "檢查器本身要抓得到");
});

test("workflow：第三方 action 固定到 commit SHA、預設唯讀權限", () => {
  for (const { f, text } of files) {
    for (const m of text.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${f}：${m[1]}`);
    assert.match(text, /^permissions:\n {2}contents: read$/m, f);
  }
});

test("main 分支保護要求的檢查名稱，都對應到真的存在的工作", () => {
  const ruleset = JSON.parse(readFileSync(".github/rulesets/main.json", "utf-8"));
  const checks: string[] = ruleset.rules.find((r: any) => r.type === "required_status_checks").parameters.required_status_checks.map((c: any) => c.context);
  const names = new Set(files.flatMap(({ text }) => [...text.matchAll(/^ {4}name: (.+)$/gm)].map((m) => m[1])));
  for (const c of checks) assert.ok(names.has(c), `找不到工作「${c}」，PR 會永遠無法合併`);
});
