import type { NextFunction, Request, Response } from "express";
import { getAuth } from "firebase-admin/auth";
import "./firebase.js";
import { childLogger } from "./logger.js";

const log = childLogger("auth");

export interface AuthUser {
  uid: string;
  email: string | null;
  name: string | null;
  picture: string | null;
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
    res.locals.user = { uid: t.uid, email: t.email ?? null, name: t.name ?? null, picture: t.picture ?? null } satisfies AuthUser;
    next();
  } catch (err) {
    log.warn({ err: (err as Error).message }, "Invalid ID token");
    res.status(401).json({ error: "登入已過期，請重新登入" });
  }
}

export const userOf = (res: Response) => res.locals.user as AuthUser;
