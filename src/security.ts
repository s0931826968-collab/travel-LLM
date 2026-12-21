/** 安全標頭與 CORS。Express 與 Cloudflare Pages 的 _headers（scripts/build-static.ts）共用同一份設定。 */
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";

export function securityHeaders({ apiOrigin = "", https = false }: { apiOrigin?: string; https?: boolean } = {}): Record<string, string> {
  const csp = [
    "default-src 'self'",
    // Firebase 登入元件由 gstatic 載入，登入視窗會用到 apis.google.com
    "script-src 'self' https://www.gstatic.com https://apis.google.com",
    // 地圖與圖表會設定行內樣式，所以 style 需要 unsafe-inline（script 不允許）
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${apiOrigin} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://api.open-meteo.com`.replace(/ {2,}/g, " "),
    "frame-src https://*.firebaseapp.com https://*.web.app https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    // Google 登入用彈出視窗，不能用 same-origin
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    ...(https ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
  };
}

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
