import type { NextFunction, Request, Response } from "express";
import { getAuth } from "firebase-admin/auth";
import { config } from "./config.js";
import "./firebase.js";
import { childLogger } from "./logger.js";

const log = childLogger("auth");

export interface AuthUser {
  uid: string;
  email: string | null;
  name: string | null;
  picture: string | null;
  emailVerified: boolean;
}

/**
 * 驗證 Firebase ID Token（前端 Google 登入後取得，放在 Authorization: Bearer 標頭）。
 * 成功時把使用者放在 res.locals.user；uid 只能來自已驗證的 token，不能由前端指定。
 */
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) return res.status(401).json({ error: "請先登入" });
  try {
    const t = await getAuth().verifyIdToken(header.slice(7));
    res.locals.user = { uid: t.uid, email: t.email ?? null, name: t.name ?? null, picture: t.picture ?? null, emailVerified: t.email_verified === true } satisfies AuthUser;
    next();
  } catch (err) {
    log.warn({ err: (err as Error).message }, "Invalid ID token");
    res.status(401).json({ error: "登入已過期，請重新登入" });
  }
}

export const userOf = (res: Response) => res.locals.user as AuthUser;

/** 是否為管理員：Email 必須經 Google 驗證，且在 ADMIN_EMAILS 名單中 */
export const isAdmin = (u: AuthUser | undefined) =>
  Boolean(u?.email && u.emailVerified && config.adminEmails.includes(u.email.toLowerCase()));

/** 管理後台：先驗證登入，再檢查管理員名單 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireUser(req, res, () => {
    const u = userOf(res);
    if (!isAdmin(u)) {
      log.warn({ uid: u.uid, email: u.email }, "Admin access denied");
      return res.status(403).json({ error: "你沒有管理權限" });
    }
    next();
  });
}
