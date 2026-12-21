/** 後台修改景點後，觸發 Cloudflare Pages 重新建置靜態目錄（5 分鐘內的多次修改合併成一次） */
import { config } from "./config.js";
import { childLogger } from "./logger.js";

const log = childLogger("catalog");
let timer: NodeJS.Timeout | null = null;

export function scheduleCatalogPublish() {
  if (!config.pagesDeployHookUrl) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    fetch(config.pagesDeployHookUrl, { method: "POST", signal: AbortSignal.timeout(15_000) })
      .then((r) => log.info({ status: r.status }, "Pages rebuild requested"))
      .catch((err) => log.warn({ name: (err as Error).name }, "Pages rebuild request failed"));
  }, 5 * 60_000);
}
