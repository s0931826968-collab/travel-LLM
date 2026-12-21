/**
 * 記憶體監控：每 2 秒取樣一次 RSS，記錄峰值。
 *  - 超過警戒值（預設 400 MB，MEMORY_WARN_MB）時寫一筆 warn log，降回後再超過才會再寫
 *  - 每 10 分鐘寫一筆 info log，方便在 Render Logs 看長期趨勢
 * Render 免費方案上限 512 MB；超過會被強制重啟（使用者看到 502）。
 */
import { notify } from "./alerts.js";
import { childLogger } from "./logger.js";

const log = childLogger("memory");
const MB = 1048576;
const WARN_MB = Number(process.env.MEMORY_WARN_MB ?? 400);

export interface MemorySnapshot {
  rssMB: number;
  heapUsedMB: number;
  externalMB: number;
  peakRssMB: number;
  peakAt: string | null;
}

let peakRss = 0;
let peakAt: number | null = null;
let over = false;

function sample() {
  const m = process.memoryUsage();
  if (m.rss > peakRss) {
    peakRss = m.rss;
    peakAt = Date.now();
  }
  const rssMB = Math.round(m.rss / MB);
  if (rssMB >= WARN_MB && !over) {
    over = true;
    log.warn({ rssMB, heapUsedMB: Math.round(m.heapUsed / MB), limitMB: WARN_MB }, "Memory above warning threshold");
    notify("memory", `⚠️ 記憶體 ${rssMB} MB，超過警戒值 ${WARN_MB} MB。`);
  } else if (rssMB < WARN_MB * 0.9) {
    over = false;
  }
  return m;
}

export function memorySnapshot(): MemorySnapshot {
  const m = sample();
  return {
    rssMB: Math.round(m.rss / MB),
    heapUsedMB: Math.round(m.heapUsed / MB),
    externalMB: Math.round(m.external / MB),
    peakRssMB: Math.round(peakRss / MB),
    peakAt: peakAt ? new Date(peakAt).toISOString() : null,
  };
}

let started = false;
export function startMemoryMonitor() {
  if (started) return;
  started = true;
  log.info(memorySnapshot(), "Memory at startup");
  setInterval(sample, 2000).unref();
  setInterval(() => log.info(memorySnapshot(), "Memory"), 10 * 60 * 1000).unref();
}
