/**
 * 關鍵字檢索（BM25）：Embedding API 失敗時的備援，完全在記憶體中計算，不需要任何模型。
 * 中文沒有空白分詞，這裡用「字的二元組」（例如 台北101 → 台北、北1、10、01），英文與數字以單字為單位。
 * 景點約一百筆，索引只佔幾百 KB。
 */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const lower = text.toLowerCase().replace(/臺/g, "台");
  for (const m of lower.matchAll(/[a-z0-9]+|[\u3400-\u9fff\uf900-\ufaff]+/g)) {
    const w = m[0];
    if (/^[a-z0-9]+$/.test(w)) {
      if (w.length >= 2) out.push(w);
      continue;
    }
    if (w.length === 1) out.push(w);
    for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

export interface Bm25Index<T> {
  items: T[];
  score: (query: string) => { item: T; score: number }[];
}

export function buildBm25<T>(items: T[], textOf: (item: T) => string, { k1 = 1.2, b = 0.75 } = {}): Bm25Index<T> {
  const docs = items.map((item) => {
    const tf = new Map<string, number>();
    const tokens = tokenize(textOf(item));
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { tf, len: tokens.length };
  });
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const avgdl = docs.reduce((n, d) => n + d.len, 0) / Math.max(docs.length, 1) || 1;
  const N = docs.length;
  const idf = (t: string) => {
    const n = df.get(t) ?? 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };
  return {
    items,
    score(query) {
      const terms = [...new Set(tokenize(query))];
      return docs.map((d, i) => {
        let s = 0;
        for (const t of terms) {
          const f = d.tf.get(t);
          if (!f) continue;
          s += idf(t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avgdl)));
        }
        return { item: items[i], score: s };
      });
    },
  };
}
