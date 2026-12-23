import type { NextFunction, Request, Response } from "express";
import { getAuth } from "firebase-admin/auth";
import { getMeta, isEnvAdmin, type Tier } from "./access.js";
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

const DISABLED_MSG = "此帳號已被停用，如有疑問請聯絡網站管理員";

/**
 * 驗證 Firebase ID Token（Authorization: Bearer）。
 * checkRevoked：被停用或被強制登出的帳號，舊的 token 也會立即失效。
 * 回傳 null 代表沒帶 token；token 無效時丟出錯誤（status 401／403）。
 */
async function verify(req: Request): Promise<AuthUser | null> {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) return null;
  let t;
  try {
    t = await getAuth().verifyIdToken(header.slice(7), true);
  } catch (err) {
    const code = (err as { code?: string }).code ?? "";
    if (code === "auth/user-disabled") throw Object.assign(new Error(DISABLED_MSG), { status: 403 });
    log.warn({ err: (err as Error).message }, "Invalid ID token");
    throw Object.assign(new Error("登入已過期，請重新登入"), { status: 401 });
  }
  if ((await getMeta(t.uid)).disabled) throw Object.assign(new Error(DISABLED_MSG), { status: 403 });
  return { uid: t.uid, email: t.email ?? null, name: t.name ?? null, picture: t.picture ?? null, emailVerified: t.email_verified === true };
}

const fail = (res: Response, err: unknown) => res.status((err as { status?: number }).status ?? 401).json({ error: (err as Error).message });

/** 必須登入：成功時把使用者放在 res.locals.user；uid 只能來自已驗證的 token */
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  let u: AuthUser | null;
  try {
    u = await verify(req);
  } catch (err) {
    return fail(res, err);
  }
  if (!u) return res.status(401).json({ error: "請先登入" });
  res.locals.user = u;
  next();
}

/** 可登入可不登入（AI 功能）：有登入就放 res.locals.user，沒登入當作訪客 */
export async function optionalUser(req: Request, res: Response, next: NextFunction) {
  try {
    res.locals.user = (await verify(req)) ?? undefined;
  } catch (err) {
    return fail(res, err);
  }
  next();
}

export const userOf = (res: Response) => res.locals.user as AuthUser;
export const maybeUserOf = (res: Response) => res.locals.user as AuthUser | undefined;

/**
 * 管理員角色（Email 都必須經 Google 驗證）：
 *  - owner：ADMIN_EMAILS 名單中的系統管理員，可以指派管理員、刪除帳號、調整等級權限、看稽核紀錄
 *  - admin：由後台指派，只能管理景點、會員等級與停用一般帳號
 */
export type AdminRole = "owner" | "admin";
export async function adminRole(u: AuthUser | undefined): Promise<AdminRole | null> {
  if (!u?.email || !u.emailVerified) return null;
  if (isEnvAdmin(u.email)) return "owner";
  return (await getMeta(u.uid)).isAdmin ? "admin" : null;
}
export const isAdmin = async (u: AuthUser | undefined) => (await adminRole(u)) !== null;

/** 目前使用者的等級（沒登入＝訪客） */
export async function tierOf(u: AuthUser | undefined): Promise<Tier> {
  return u ? (await getMeta(u.uid)).tier : "guest";
}

/** 管理後台：先驗證登入，再檢查管理員身分 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireUser(req, res, () => {
    const u = userOf(res);
    adminRole(u)
      .then((role) => {
        if (role) {
          res.locals.adminRole = role;
          return next();
        }
        log.warn({ uid: u.uid }, "Admin access denied");
        res.status(403).json({ error: "你沒有管理權限" });
      })
      .catch(next);
  });
}

export const isOwner = (res: Response) => (res.locals.adminRole as AdminRole | undefined) === "owner";
export const OWNER_ONLY = "只有系統管理員（ADMIN_EMAILS）可以執行這個操作";
/** 高風險操作：只允許系統管理員（要接在 requireAdmin 後面） */
export function requireOwner(_req: Request, res: Response, next: NextFunction) {
  if (isOwner(res)) return next();
  log.warn({ uid: userOf(res).uid }, "Owner access denied");
  res.status(403).json({ error: OWNER_ONLY });
}
