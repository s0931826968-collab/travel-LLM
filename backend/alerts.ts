/**
 * 告警：把重要事件送到 ALERT_WEBHOOK_URL（Discord 或 Slack 的 Incoming Webhook）。
 * 沒設定時只寫 log。同一種告警 30 分鐘內只送一次；內容不含使用者資料。
 */
import { config } from "./config.js";
import { childLogger } from "./logger.js";

const log = childLogger("alerts");
const COOLDOWN_MS = 30 * 60_000;
const lastSent = new Map<string, number>();

export function notify(key: string, text: string) {
  const now = Date.now();
  if (now - (lastSent.get(key) ?? 0) < COOLDOWN_MS) return;
  for (const [k, at] of lastSent) if (now - at >= COOLDOWN_MS) lastSent.delete(k);
  lastSent.set(key, now);
  log.warn({ key }, `ALERT ${text}`);
  if (!config.alertWebhookUrl) return;
  const message = `【旅途小幫手】${text}`;
  const host = URL.canParse(config.alertWebhookUrl) ? new URL(config.alertWebhookUrl).hostname : "";
  const isDiscord = ["discord.com", "discordapp.com"].some((d) => host === d || host.endsWith(`.${d}`));
  const body = isDiscord ? { content: message } : { text: message };
  fetch(config.alertWebhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) })
    .then((r) => { if (!r.ok) log.error({ status: r.status }, "Alert webhook rejected"); })
    // 錯誤訊息可能含 webhook 網址（等同密鑰），只記錄種類
    .catch((err) => log.error({ name: (err as Error).name }, "Alert webhook failed"));
}
