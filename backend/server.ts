/** 啟動伺服器。API 路由在 app.ts（分開是為了讓整合測試可以直接載入 app） */
import { notify } from "./alerts.js";
import { app, warmUp } from "./app.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { startMemoryMonitor } from "./memory.js";
import { startRetention } from "./retention.js";

app.listen(config.port, () => {
  startMemoryMonitor();
  if (!config.maintenance) {
    startRetention();
    warmUp().catch((err) => logger.warn({ err: (err as Error).message }, "Warm-up failed"));
  }
  logger.info(`🌏 Travel RAG server running at http://localhost:${config.port}`);
});

process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "Unhandled rejection");
  notify("unhandled-rejection", "🔥 伺服器發生未處理的錯誤，請查看 Render Logs。");
});
