/**
 * 預先下載 embedding 模型（部署建置時執行：npm run warmup）。
 * 模型會快取在 node_modules 裡，跟著建置結果一起部署，伺服器重新啟動後第一次查詢不用再下載。
 */
import { embed, EMBEDDING_DIM } from "../src/embeddings.js";

const start = Date.now();
const v = await embed("暖機測試");
if (v.length !== EMBEDDING_DIM) throw new Error(`embedding 維度不正確：${v.length}`);
console.log(`embedding 模型已就緒（${Date.now() - start} ms，記憶體 ${Math.round(process.memoryUsage().rss / 1048576)} MB）`);
process.exit(0);
