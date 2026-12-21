/**
 * 管理後台 API（/api/admin/*）：景點的新增、查詢、修改、刪除，以及首頁精選。
 *  - 只有 ADMIN_EMAILS 名單中、經 Google 驗證的 Email 可以使用（requireAdmin）
 *  - 刪除＝移到 destinationsTrash 回收桶，可還原，不會直接刪除資料
 *  - 新增／修改會重新產生 embedding，AI 檢索立即使用新內容
 *  - 座標與照片只能來自可信來源（OpenStreetMap、Wikimedia Commons），由 /lookup 查詢後由管理員確認套用
 */
import { Router, type Response } from "express";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { createUsersRouter } from "./adminUsers.js";
import { memorySnapshot } from "./memory.js";
import { globalUsageToday } from "./aiBudget.js";
import { audit as writeAudit, recentAudit } from "./audit.js";
import { requireAdmin, requireOwner, userOf } from "./auth.js";
import { metricsSnapshot } from "./metrics.js";
import { COLLECTIONS, config } from "./config.js";
import { db } from "./firebase.js";
import { childLogger } from "./logger.js";
import { DestinationSchema, LookupSchema, upsertDestination } from "./rag.js";
import { IMPORT_COUNTRIES, buildDrafts } from "./importer.js";
import { geocodeStrict, wikiImages } from "./sources.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, placeOf } from "../shared/taxonomy.js";

const log = childLogger("admin");
const destinations = () => db.collection(COLLECTIONS.destinations);
const trash = () => db.collection(COLLECTIONS.destinationsTrash);

export const MAX_FEATURED = 24;

const Id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,59}$/, "代碼只能使用小寫英文、數字與連字號，例如 jp-kyoto");
const Text = (max: number) => z.string().trim().max(max);
const ids = (list: readonly { id: string }[]) => new Set(list.map((x) => x.id));
const CATEGORY_IDS = ids(CATEGORIES);
const AUDIENCE_IDS = ids(AUDIENCES);
const BUDGET_IDS = ids(BUDGET_LEVELS);

/** 後台可編輯的景點欄位（精選設定另外由 /featured 管理） */
export const AdminDestinationSchema = DestinationSchema.omit({ featured: true, featuredOrder: true }).extend({
  name: Text(60).min(1, "請輸入景點名稱"),
  country: z.string().refine((c) => Boolean(placeOf(c).continent), "請從清單選擇國家"),
  city: Text(60).min(1, "請輸入城市／地區"),
  description: Text(3000).min(1, "請輸入介紹"),
  bestSeason: Text(60).default(""),
  budget: z.string().refine((b) => b === "" || BUDGET_IDS.has(b), "預算等級不正確").default(""),
  tags: z.array(Text(20).min(1)).max(20).default([]),
  tips: z.array(Text(200).min(1)).max(10).default([]),
  foods: z.array(Text(40).min(1)).max(15).default([]),
  months: z.array(z.number().int().min(1).max(12)).max(12).default([]).transform((m) => [...new Set(m)].sort((a, b) => a - b)),
  categories: z.array(z.string().refine((c) => CATEGORY_IDS.has(c), "旅遊類型不正確")).default([]),
  audiences: z.array(z.string().refine((a) => AUDIENCE_IDS.has(a), "適合族群不正確")).default([]),
  days: z
    .object({ min: z.number().int().min(1).max(60), max: z.number().int().min(1).max(60) })
    .refine((d) => d.min <= d.max, "建議天數：最少天數不能大於最多天數")
    .nullable()
    .default(null),
});

export const SaveBody = z.object({ data: AdminDestinationSchema, lookup: LookupSchema.optional() });
export const CreateBody = SaveBody.extend({ id: Id });
export const FeaturedBody = z.object({ ids: z.array(Id).max(MAX_FEATURED, `首頁精選最多 ${MAX_FEATURED} 個`) });
export const LookupBody = z.object({
  geoQuery: Text(200).optional(),
  wikiTitle: Text(200).optional(),
  wikiTitleEn: Text(200).optional(),
});

export const AutoLookupBody = z.object({
  name: Text(60).min(1, "請輸入景點名稱"),
  city: Text(60).default(""),
  country: Text(60).default(""),
});
export const ImportBody = z.object({
  country: z.string().refine((c) => c in IMPORT_COUNTRIES, "請選擇國家"),
  count: z.number().int().min(1).max(20).default(10),
  exclude: z.array(z.string().regex(/^Q\d+$/)).max(200).default([]),
});
const unique = (list: string[]) => [...new Set(list.map((x) => x.trim()).filter(Boolean))];

const millis = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : null);
const badRequest = (res: Response, err: z.ZodError) =>
  res.status(400).json({ error: err.issues[0]?.message ?? "資料格式錯誤", issues: err.issues.slice(0, 10) });

/** 後台列表用：公開欄位＋查詢設定＋更新時間（不含向量） */
function adminView(id: string, raw: FirebaseFirestore.DocumentData) {
  const { lookup, updatedAt, deletedAt } = raw;
  const parsed = DestinationSchema.safeParse(raw);
  return {
    id,
    ...(parsed.success ? parsed.data : { name: raw.name ?? id, country: raw.country ?? "", city: raw.city ?? "" }),
    lookup: LookupSchema.parse(lookup ?? {}),
    updatedAt: millis(updatedAt),
    deletedAt: millis(deletedAt),
  };
}

export function createAdminRouter({ onChange }: { onChange: () => void }) {
  const router = Router();
  router.use(requireAdmin);
  // 帳號管理與等級權限
  router.use(createUsersRouter());

  const audit = (res: Response, action: string, detail: Record<string, unknown>) =>
    writeAudit(userOf(res).uid, action, detail);

  router.get("/destinations", async (_req, res, next) => {
    try {
      const snap = await destinations().select(...Object.keys(DestinationSchema.shape), "lookup", "updatedAt").get();
      res.json(snap.docs.map((d) => adminView(d.id, d.data())));
    } catch (err) {
      next(err);
    }
  });

  router.post("/destinations", async (req, res, next) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { id, data, lookup } = parsed.data;
    try {
      const [exists, inTrash] = await Promise.all([destinations().doc(id).get(), trash().doc(id).get()]);
      if (exists.exists) return res.status(409).json({ error: `代碼「${id}」已經有景點使用` });
      if (inTrash.exists) return res.status(409).json({ error: `回收桶裡有代碼「${id}」的景點，請先還原或換一個代碼` });
      await upsertDestination({ ...data, featured: false, featuredOrder: null }, id, lookup);
      await destinations().doc(id).set({ createdAt: FieldValue.serverTimestamp(), updatedBy: userOf(res).uid }, { merge: true });
      onChange();
      await audit(res, "create", { id, name: data.name });
      res.status(201).json({ id });
    } catch (err) {
      next(err);
    }
  });

  router.put("/destinations/:id", async (req, res, next) => {
    const id = Id.safeParse(req.params.id);
    if (!id.success) return badRequest(res, id.error);
    const parsed = SaveBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const doc = await destinations().doc(id.data).get();
      if (!doc.exists) return res.status(404).json({ error: "找不到這個景點" });
      // 精選設定不在編輯表單裡：沿用原本的值
      const { featured = false, featuredOrder = null } = doc.data() ?? {};
      await upsertDestination({ ...parsed.data.data, featured, featuredOrder }, id.data, parsed.data.lookup);
      await destinations().doc(id.data).set({ updatedBy: userOf(res).uid }, { merge: true });
      onChange();
      await audit(res, "update", { id: id.data, name: parsed.data.data.name });
      res.json({ id: id.data });
    } catch (err) {
      next(err);
    }
  });

  /** 刪除：整筆（含向量）移到回收桶，可還原 */
  router.delete("/destinations/:id", async (req, res, next) => {
    const id = Id.safeParse(req.params.id);
    if (!id.success) return badRequest(res, id.error);
    try {
      const ref = destinations().doc(id.data);
      await db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (!doc.exists) throw Object.assign(new Error("找不到這個景點"), { status: 404 });
        tx.set(trash().doc(id.data), { ...doc.data(), featured: false, featuredOrder: null, deletedAt: FieldValue.serverTimestamp(), deletedBy: userOf(res).uid });
        tx.delete(ref);
      });
      onChange();
      await audit(res, "delete", { id: id.data });
      res.json({ ok: true });
    } catch (err) {
      if ((err as { status?: number }).status === 404) return res.status(404).json({ error: "找不到這個景點" });
      next(err);
    }
  });

  router.get("/trash", async (_req, res, next) => {
    try {
      const snap = await trash().select(...Object.keys(DestinationSchema.shape), "lookup", "updatedAt", "deletedAt").get();
      res.json(snap.docs.map((d) => adminView(d.id, d.data())).sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)));
    } catch (err) {
      next(err);
    }
  });

  router.post("/trash/:id/restore", async (req, res, next) => {
    const id = Id.safeParse(req.params.id);
    if (!id.success) return badRequest(res, id.error);
    try {
      const from = trash().doc(id.data);
      const to = destinations().doc(id.data);
      await db.runTransaction(async (tx) => {
        const [doc, existing] = await Promise.all([tx.get(from), tx.get(to)]);
        if (!doc.exists) throw Object.assign(new Error("回收桶裡沒有這個景點"), { status: 404 });
        if (existing.exists) throw Object.assign(new Error(`代碼「${id.data}」已經有景點使用`), { status: 409 });
        const { deletedAt: _d, deletedBy: _b, ...data } = doc.data()!;
        tx.set(to, { ...data, updatedAt: FieldValue.serverTimestamp(), updatedBy: userOf(res).uid });
        tx.delete(from);
      });
      onChange();
      await audit(res, "restore", { id: id.data });
      res.json({ ok: true });
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status) return res.status(status).json({ error: (err as Error).message });
      next(err);
    }
  });

  /** 設定首頁精選：ids 依序即為顯示順序；不在清單中的景點取消精選（不重新產生 embedding） */
  router.put("/featured", async (req, res, next) => {
    const parsed = FeaturedBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const list = [...new Set(parsed.data.ids)];
    try {
      const [current, picked] = await Promise.all([
        destinations().where("featured", "==", true).select().get(),
        Promise.all(list.map((id) => destinations().doc(id).get())),
      ]);
      const missing = list.filter((_, i) => !picked[i].exists);
      if (missing.length) return res.status(404).json({ error: `找不到景點：${missing.join("、")}` });
      const batch = db.batch();
      for (const d of current.docs) if (!list.includes(d.id)) batch.set(d.ref, { featured: false, featuredOrder: null }, { merge: true });
      list.forEach((id, i) => batch.set(destinations().doc(id), { featured: true, featuredOrder: i + 1 }, { merge: true }));
      await batch.commit();
      onChange();
      await audit(res, "featured", { ids: list });
      res.json({ ids: list });
    } catch (err) {
      next(err);
    }
  });

  /** 從可信來源查座標與照片（只回傳預覽，由管理員確認後才存） */
  router.post("/lookup", async (req, res, next) => {
    const parsed = LookupBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { geoQuery, wikiTitle, wikiTitleEn } = parsed.data;
    try {
      const [location, image] = await Promise.all([
        geoQuery ? geocodeStrict(geoQuery).catch((err) => (log.warn({ err: err.message }, "geocode failed"), null)) : null,
        (async () => {
          if (wikiTitle) {
            const zh = (await wikiImages([wikiTitle], "zh")).get(wikiTitle);
            if (zh) return zh;
          }
          return wikiTitleEn ? ((await wikiImages([wikiTitleEn], "en")).get(wikiTitleEn) ?? null) : null;
        })().catch((err) => (log.warn({ err: err.message }, "wiki image failed"), null)),
      ]);
      res.json({ location, image });
    } catch (err) {
      next(err);
    }
  });

  /**
   * 依景點名稱、城市、國家自動查詢：由精確到寬鬆依序嘗試，回傳第一個查到的結果與實際使用的搜尋字串。
   * 只回傳預覽，仍由前端顯示來源後才寫入。
   */
  router.post("/lookup/auto", async (req, res, next) => {
    const parsed = AutoLookupBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { name, city, country } = parsed.data;
    const geoCandidates = unique([
      [name, city, country],
      [name, country],
      [name],
      [city, country],
    ].map((parts) => parts.filter(Boolean).join(", ")));
    const wikiCandidates = unique([name, city]);
    try {
      const [geo, wiki] = await Promise.all([
        (async () => {
          for (const q of geoCandidates) {
            const location = await geocodeStrict(q).catch((err) => (log.warn({ err: err.message }, "geocode failed"), null));
            if (location) return { location, geoQuery: q, approximate: q === `${city}, ${country}` && name !== city };
          }
          return { location: null, geoQuery: null, approximate: false };
        })(),
        (async () => {
          const found = await wikiImages(wikiCandidates, "zh").catch((err) => (log.warn({ err: err.message }, "wiki image failed"), null));
          const title = wikiCandidates.find((t) => found?.get(t));
          return title
            ? { image: found!.get(title)!, wikiTitle: title, approximate: title !== name }
            : { image: null, wikiTitle: null, approximate: false };
        })(),
      ]);
      res.json({ geo, wiki });
    } catch (err) {
      next(err);
    }
  });

  /**
   * 一鍵匯入：從 Wikidata／維基百科找出資料庫裡還沒有的景點，只回傳草稿；
   * 管理員勾選後由前端逐筆呼叫 POST /destinations 寫入。exclude 用來「再找一批」時略過畫面上已列出的。
   */
  router.post("/import/preview", async (req, res, next) => {
    const parsed = ImportBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const started = Date.now();
      const result = await buildDrafts(parsed.data);
      await audit(res, "import-preview", { country: parsed.data.country, found: result.drafts.length, ms: Date.now() - started });
      res.json(result);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status) return res.status(status).json({ error: (err as Error).message });
      next(err);
    }
  });

  /** 系統狀態：部署版本、記憶體、維護模式、代理與 IP 判斷（確認 TRUST_PROXY 設定是否正確） */
  router.get("/system", async (req, res, next) => {
    const ai = await globalUsageToday().catch(next);
    if (!ai) return;
    res.json({
      ai,
      metrics: metricsSnapshot(),
      warnings: [
        ...(process.env.USAGE_SALT ? [] : ["沒有設定 USAGE_SALT，訪客 IP 雜湊使用可預測的預設值"]),
        ...(config.alertWebhookUrl ? [] : ["沒有設定 ALERT_WEBHOOK_URL，異常時只會寫 log，不會通知你"]),
      ],
      commit: config.commit,
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      memoryMB: (({ rssMB, heapUsedMB, externalMB, peakRssMB, peakAt }) => ({ rss: rssMB, heapUsed: heapUsedMB, external: externalMB, peak: peakRssMB, peakAt }))(memorySnapshot()),
      maintenance: config.maintenance,
      trustProxy: config.trustProxy,
      ip: req.ip ?? null,
      forwardedFor: String(req.headers["x-forwarded-for"] ?? ""),
      onRender: Boolean(process.env.RENDER),
    });
  });

  /** 稽核紀錄：誰在什麼時候做了什麼管理操作 */
  router.get("/audit", requireOwner, async (req, res, next) => {
    try {
      res.json(await recentAudit(Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 50, 1), 200)));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
