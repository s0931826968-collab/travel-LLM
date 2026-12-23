/** 啟動伺服器。API 路由在 app.ts（分開是為了讓整合測試可以直接載入 app） */
import { notify } from "./alerts.js";
import { app, warmUp } from "./app.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { startMemoryMonitor } from "./memory.js";
import { startRetention } from "./retention.js";
import { aiDrain, closeGracefully } from "./shutdown.js";

const server = app.listen(config.port, () => {
  startMemoryMonitor();
  if (!config.maintenance) {
    startRetention();
    warmUp().catch((err) => logger.warn({ err: (err as Error).message }, "Warm-up failed"));
  }
  logger.info(`🌏 Travel RAG server running at http://localhost:${config.port}`);
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "Shutting down, waiting for requests in progress");
  const drained = await closeGracefully(server, aiDrain);
  logger.info({ drained }, "Shutdown complete");
  process.exit(0);
}
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => void shutdown(signal));

process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "Unhandled rejection");
  notify("unhandled-rejection", "🔥 伺服器發生未處理的錯誤，請查看 Render Logs。");
});
