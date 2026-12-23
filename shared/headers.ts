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
