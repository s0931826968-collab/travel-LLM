import path from "node:path";
import pino from "pino";
import { config } from "./config.js";

/**
 * 應用程式 logger：
 *  - 終端機：彩色易讀格式 (pino-pretty)
 *  - 檔案：logs/app.log，JSON 一行一筆，方便 grep / 匯入分析工具
 *  - 檔案：logs/error.log，只記錄 error 以上
 */
const logFile = path.resolve(config.logDir, "app.log");
const errorFile = path.resolve(config.logDir, "error.log");

export const logger = pino({
  level: config.logLevel,
  base: { app: "travel-rag" },
  timestamp: pino.stdTimeFunctions.isoTime,
  // 避免把金鑰之類的東西寫進 log
  redact: ["req.headers.authorization", "req.headers.cookie", "*.apiKey"],
  transport: {
    targets: [
      {
        target: "pino-pretty",
        level: config.logLevel,
        options: { colorize: Boolean(process.stdout.isTTY), translateTime: "SYS:yyyy-mm-dd HH:MM:ss" },
      },
      { target: "pino/file", level: config.logLevel, options: { destination: logFile, mkdir: true } },
      { target: "pino/file", level: "error", options: { destination: errorFile, mkdir: true } },
    ],
  },
});

/** 為某個模組建立子 logger，例如 childLogger("rag") */
export const childLogger = (module: string) => logger.child({ module });
