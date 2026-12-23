/**
 * 管理後台：帳號管理與等級權限（掛在 /api/admin 底下，已經過 requireAdmin）
 *  - 列出所有帳號（Firebase Auth＋Firestore users 文件）與使用狀況
 *  - 修改等級（一般／VIP）、指派或取消管理員、停用／啟用、刪除帳號
 *  - 調整各等級的每日 AI 次數與功能開關
 * 分權：指派管理員、刪除帳號、調整等級權限只有系統管理員（ADMIN_EMAILS）可以做，見 auth.ts 的 AdminRole。
 * 安全規則：不能對自己停用、刪除或取消管理員；ADMIN_EMAILS 裡的管理員不能被取消、停用或刪除；
 * 管理員要先取消管理員身分才能停用或刪除。
 */
import { Router, type Response } from "express";
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { PoliciesSchema, forgetMeta, getPolicies, isEnvAdmin, savePolicies, usageByUidToday } from "./access.js";
import { audit as writeAudit } from "./audit.js";
import { OWNER_ONLY, isOwner, requireOwner, userOf } from "./auth.js";
import { COLLECTIONS } from "./config.js";
import { db } from "./firebase.js";
import { deleteAccount } from "./users.js";

const users = () => db.collection(COLLECTIONS.users);
const millis = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : null);

export const UpdateBody = z
  .object({
    tier: z.enum(["normal", "vip"]).optional(),
    isAdmin: z.boolean().optional(),
    disabled: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "沒有要修改的欄位");
export const DeleteBody = z.object({ confirmEmail: z.string().trim().min(1, "請輸入要刪除的帳號 Email 以確認") });

async function allAuthUsers(): Promise<UserRecord[]> {
  const out: UserRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    out.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken && out.length < 10_000);
  return out;
}

export function createUsersRouter() {
  const router = Router();
  const audit = (res: Response, action: string, detail: Record<string, unknown>) =>
    writeAudit(userOf(res).uid, action, detail);

  router.get("/users", async (_req, res, next) => {
    try {
      const [authUsers, docs, usage] = await Promise.all([
        allAuthUsers(),
        users().select("profile", "tier", "isAdmin", "disabled", "favorites", "createdAt").get(),
        usageByUidToday(),
      ]);
      const byUid = new Map(docs.docs.map((d) => [d.id, d.data()]));
      const tripCounts = new Map(
        await Promise.all(authUsers.map(async (u) => [u.uid, (await users().doc(u.uid).collection("trips").count().get()).data().count] as const)),
      );
      const list = authUsers.map((u) => {
        const d = byUid.get(u.uid) ?? {};
        const envAdmin = isEnvAdmin(u.email);
        return {
          uid: u.uid,
          email: u.email ?? null,
          name: d.profile?.nickname || u.displayName || null,
          picture: u.photoURL ?? null,
          emailVerified: u.emailVerified,
          tier: d.tier === "vip" ? "vip" : "normal",
          isAdmin: envAdmin || d.isAdmin === true,
          adminSource: envAdmin ? "env" : d.isAdmin === true ? "console" : null,
          disabled: u.disabled,
          trips: tripCounts.get(u.uid) ?? 0,
          favorites: Array.isArray(d.favorites) ? d.favorites.length : 0,
          aiToday: usage.get(u.uid) ?? 0,
          createdAt: Date.parse(u.metadata.creationTime) || millis(d.createdAt),
          lastLoginAt: u.metadata.lastSignInTime ? Date.parse(u.metadata.lastSignInTime) : null,
        };
      });
      list.sort((a, b) => (b.lastLoginAt ?? 0) - (a.lastLoginAt ?? 0));
      res.json(list);
    } catch (err) {
      next(err);
    }
  });

  router.put("/users/:uid", async (req, res, next) => {
    const parsed = UpdateBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "資料格式錯誤" });
    const uid = String(req.params.uid);
    const me = userOf(res);
    const body = parsed.data;
    if (body.isAdmin !== undefined && !isOwner(res)) return res.status(403).json({ error: OWNER_ONLY });
    try {
      const target = await getAuth().getUser(uid).catch(() => null);
      if (!target) return res.status(404).json({ error: "找不到這個帳號" });
      const envAdmin = isEnvAdmin(target.email);
      const doc = (await users().doc(uid).get()).data() ?? {};
      const wasAdmin = envAdmin || doc.isAdmin === true;
      if (wasAdmin && uid !== me.uid && !isOwner(res)) return res.status(403).json({ error: "只有系統管理員可以修改其他管理員的帳號" });

      if (uid === me.uid && (body.isAdmin === false || body.disabled === true)) {
        return res.status(400).json({ error: "不能取消自己的管理員身分或停用自己的帳號" });
      }
      if (envAdmin && (body.isAdmin === false || body.disabled === true)) {
        return res.status(400).json({ error: "這個管理員設定在伺服器的 ADMIN_EMAILS，不能在後台取消或停用" });
      }
      if (body.disabled === true && wasAdmin && body.isAdmin !== false) {
        return res.status(400).json({ error: "請先取消管理員身分，再停用這個帳號" });
      }
      if (body.isAdmin === true && !(target.email && target.emailVerified)) {
        return res.status(400).json({ error: "只有 Email 已經過 Google 驗證的帳號可以設為管理員" });
      }

      const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp(), updatedBy: me.uid };
      if (body.tier) patch.tier = body.tier;
      if (body.isAdmin !== undefined && !envAdmin) patch.isAdmin = body.isAdmin;
      if (body.disabled !== undefined) patch.disabled = body.disabled;
      await users().doc(uid).set(patch, { merge: true });
      if (body.disabled !== undefined) {
        await getAuth().updateUser(uid, { disabled: body.disabled });
        // 停用時讓所有裝置上的登入立即失效
        if (body.disabled) await getAuth().revokeRefreshTokens(uid);
      }
      forgetMeta(uid);
      await audit(res, "update-user", { uid, ...body });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/users/:uid", requireOwner, async (req, res, next) => {
    const parsed = DeleteBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "資料格式錯誤" });
    const uid = String(req.params.uid);
    const me = userOf(res);
    try {
      if (uid === me.uid) return res.status(400).json({ error: "不能在後台刪除自己的帳號" });
      const target = await getAuth().getUser(uid).catch(() => null);
      if (!target) return res.status(404).json({ error: "找不到這個帳號" });
      if ((target.email ?? "").toLowerCase() !== parsed.data.confirmEmail.toLowerCase()) {
        return res.status(400).json({ error: "輸入的 Email 與要刪除的帳號不符" });
      }
      const doc = (await users().doc(uid).get()).data() ?? {};
      if (isEnvAdmin(target.email) || doc.isAdmin === true) return res.status(400).json({ error: "請先取消管理員身分，再刪除這個帳號" });
      await deleteAccount(uid);
      forgetMeta(uid);
      await audit(res, "delete-user", { uid });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get("/tiers", async (_req, res, next) => {
    try {
      res.json(await getPolicies());
    } catch (err) {
      next(err);
    }
  });

  router.put("/tiers", requireOwner, async (req, res, next) => {
    const parsed = PoliciesSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "等級設定格式錯誤", issues: parsed.error.issues.slice(0, 5) });
    try {
      await savePolicies(parsed.data, userOf(res).uid);
      await audit(res, "update-tiers", { policies: parsed.data });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
