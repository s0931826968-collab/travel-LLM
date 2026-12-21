/** RAG 檢索指標 */
export interface Case { q: string; expect: string[] }

export function evaluate(results: { expect: string[]; got: string[] }[]) {
  const recall = results.map((r) => r.expect.filter((id) => r.got.includes(id)).length / r.expect.length);
  const rr = results.map((r) => { const i = r.got.findIndex((id) => r.expect.includes(id)); return i < 0 ? 0 : 1 / (i + 1); });
  const mean = (a: number[]) => a.reduce((n, x) => n + x, 0) / a.length;
  return { recall: mean(recall), hit: mean(rr.map((x) => (x > 0 ? 1 : 0))), mrr: mean(rr) };
}

/** 回答中用【】標示的景點名稱：依規定只能是資料庫裡的景點 */
export const bracketNames = (text: string) => [...new Set([...text.matchAll(/【([^】]{1,40})】/g)].map((m) => m[1].trim()))];
const norm = (s: string) => s.replace(/[\s・·（）()「」]/g, "").toLowerCase();
/** 標示成資料庫景點、但資料庫沒有的名稱（＝引用幻覺） */
export function unknownNames(text: string, known: string[]) {
  const parts = known.flatMap((n) => [n, ...n.split(/[（）()・]/)]).map(norm).filter((p) => p.length >= 2);
  return bracketNames(text).filter((n) => !parts.some((p) => norm(n) === p));
}
