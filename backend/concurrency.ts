/**
 * AI 請求的並行上限：同時最多 max 個在處理，其餘排隊；排隊已滿或等太久時直接回覆「忙碌」。
 * 搭配記憶體保護：記憶體超過 rejectMB 時暫停接受新的 AI 請求，避免伺服器被平台強制重啟。
 */
export class BusyError extends Error {
  constructor(public reason: "queue" | "timeout" | "memory") {
    super("busy");
    this.name = "BusyError";
  }
}

export function createLimiter({ max, maxQueue, waitMs, memoryOk = () => true }: { max: number; maxQueue: number; waitMs: number; memoryOk?: () => boolean }) {
  let active = 0;
  const queue: { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = [];

  const next = () => {
    const w = queue.shift();
    if (!w) return;
    clearTimeout(w.timer);
    active++;
    w.resolve();
  };

  /** 取得一個處理名額；回傳的 release 必須呼叫（放在 finally） */
  async function acquire(): Promise<() => void> {
    if (!memoryOk()) throw new BusyError("memory");
    if (active < max) {
      active++;
    } else {
      if (queue.length >= maxQueue) throw new BusyError("queue");
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          const i = queue.findIndex((w) => w.timer === timer);
          if (i >= 0) queue.splice(i, 1);
          reject(new BusyError("timeout"));
        }, waitMs);
        queue.push({ resolve, reject, timer });
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      next();
    };
  }

  return { acquire, stats: () => ({ active, queued: queue.length, max }) };
}
