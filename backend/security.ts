/** 安全標頭與 CORS。Express 與 Cloudflare Pages 的 _headers（scripts/build-static.ts）共用同一份設定。 */
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";

import { securityHeaders } from "../shared/headers.js";
export { securityHeaders };

const headers = securityHeaders({ https: config.isProduction });
export function securityMiddleware(req: Request, res: Response, next: NextFunction) {
  res.set(headers);
  // API 預設不快取（可能含個人資料）；公開的景點目錄會自己覆寫
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  next();
}

/** 前後端分離時，只允許 CORS_ORIGINS 名單中的網站呼叫 API（登入用 Bearer token，不使用 cookie） */
export function corsMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith("/api/") || !config.corsOrigins.length) return next();
  res.vary("Origin");
  const origin = req.headers.origin;
  const allowed = Boolean(origin && config.corsOrigins.includes(origin));
  if (allowed) {
    res.setHeader("Access-Control-Allow-Origin", origin!);
    res.setHeader("Access-Control-Expose-Headers", "X-AI-Remaining, Retry-After, X-Request-Id");
  }
  if (req.method === "OPTIONS" && req.headers["access-control-request-method"]) {
    if (allowed) {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Max-Age", "86400");
    }
    return res.status(204).end();
  }
  next();
}
