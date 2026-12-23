/**
 * 優雅關閉：Render 部署新版本或重啟時會先送 SIGTERM，約 30 秒後才強制結束。
 *  1. 停止接受新連線與新的 AI 請求
 *  2. 等進行中的 AI 請求完成，並結算 AI 額度
 *  3. 等太久就中止 Gemini，讓使用者收到明確的訊息，額度仍會結算
 */
import type { Server } from "node:http";

export const RESTARTING_MESSAGE = "伺服器正在更新，請稍等一分鐘再試一次。";

export function createDrain() {
  const tasks = new Set<Promise<unknown>>();
  const abort = new AbortController();
  let draining = false;
  return {
    /** 等太久時中止；AI 請求要把它併入自己的 signal */
    signal: abort.signal,
    isDraining: () => draining,
    /** 登記一個關閉前要等待的工作 */
    track<T>(work: Promise<T>): Promise<T> {
      tasks.add(work);
      const done = () => tasks.delete(work);
      work.then(done, done);
      return work;
    },
    /** 等所有工作結束；超過 graceMs 就中止，再給 abortMs 收尾。回傳是否全部結束 */
    async drain(graceMs: number, abortMs: number): Promise<boolean> {
      draining = true;
      if (await settledWithin(tasks, graceMs)) return true;
      abort.abort(new Error(RESTARTING_MESSAGE));
      return settledWithin(tasks, abortMs);
    },
  };
}

async function settledWithin(tasks: Set<Promise<unknown>>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((r) => { timer = setTimeout(() => r(false), ms); });
  const all = (async () => {
    while (tasks.size) await Promise.allSettled([...tasks]);
    return true as const;
  })();
  try {
    return await Promise.race([all, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** 全站共用：app.ts 登記 AI 請求，server.ts 關閉時等待 */
export const aiDrain = createDrain();

/** 停止接受新連線，等一般請求與 AI 工作結束。全部合計最多約 graceMs + abortMs + 2 秒 */
export async function closeGracefully(server: Server, drain: ReturnType<typeof createDrain>, { graceMs = 20_000, abortMs = 4_000 } = {}): Promise<boolean> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  // keep-alive 連線在回應結束後才會變成閒置，要持續關閉
  const idle = setInterval(() => server.closeIdleConnections(), 200);
  const drained = await drain.drain(graceMs, abortMs);
  await Promise.race([closed, new Promise((r) => setTimeout(r, 2000).unref())]);
  clearInterval(idle);
  server.closeAllConnections();
  return drained;
}
