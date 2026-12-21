import type { NextFunction, Request, Response } from "express";

/**
 * 簡易記憶體內限流（每個 IP 在時間窗內的請求上限）。
 * 單機部署足夠；多台伺服器時請改用 Redis 等共享儲存。
 */
export function rateLimit({ windowMs, max }: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; reset: number }>();
  // 定期清掉過期的 IP，避免記憶體一直增加
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    if (++entry.count > max) {
      res.setHeader("Retry-After", Math.ceil((entry.reset - now) / 1000));
      res.status(429).json({ error: "請求太頻繁，請稍後再試。" });
      return;
    }
    next();
  };
}
