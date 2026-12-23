import "../support/env.js";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, GeoPoint, Timestamp } from "firebase-admin/firestore";
import { db } from "../../backend/firebase.js";
import { applyRestore, createBackup, pack, planRestore, restoreAuthUsers, unpack } from "../../scripts/lib/fullBackup.js";
import { clearAll } from "../support/helpers.js";

before(clearAll);
after(() => { setTimeout(() => process.exit(), 200).unref(); });

test("備份 → 災難 → 還原：內容、子集合、特殊型別與登入帳號都一致", async () => {
  const at = Timestamp.fromMillis(1_700_000_000_123);
  await db.doc("destinations/a").set({ name: "京都", embedding: FieldValue.vector([0.1, 0.2, 0.3]), updatedAt: at, geo: new GeoPoint(35, 135), ref: db.doc("users/u1"), bytes: Buffer.from("hi"), odd: { $ts: "使用者自己的資料" }, list: [{ a: null }] });
  await db.doc("users/u1/trips/t1").set({ name: "孤兒行程（上層文件不存在）" });
  await getAuth().createUser({ uid: "backup-user", email: "backup@example.com", emailVerified: true });

  const file = pack(await createBackup("demo-travel"), "正確的密碼");
  assert.throws(() => unpack(file, "錯誤的密碼"), /無法解密/);
  assert.throws(() => unpack(file), /BACKUP_PASSPHRASE/);
  assert.equal(file.includes("京都"), false);
  const backup = unpack(file, "正確的密碼");
  assert.equal(backup.meta.docs, 2);

  await clearAll();
  await getAuth().deleteUser("backup-user");
  await db.doc("destinations/a").set({ name: "被改壞了", extra: true });
  await db.doc("destinations/new").set({ name: "備份後新增" });

  const plan = await planRestore(backup);
  assert.deepEqual([plan.create, plan.overwrite], [1, 1]);
  assert.equal((await db.doc("destinations/a").get()).data()?.name, "被改壞了", "預覽不能寫入");
  await applyRestore(plan.docs);
  assert.ok((await restoreAuthUsers(backup.authUsers)) >= 1);

  const d = (await db.doc("destinations/a").get()).data()!;
  assert.equal(d.name, "京都");
  assert.equal("extra" in d, false);
  assert.deepEqual(d.embedding.toArray(), [0.1, 0.2, 0.3]);
  assert.ok(d.updatedAt.isEqual(at));
  assert.equal(d.geo.latitude, 35);
  assert.equal(d.ref.path, "users/u1");
  assert.equal(Buffer.from(d.bytes).toString(), "hi");
  assert.deepEqual(d.odd, { $ts: "使用者自己的資料" });
  assert.equal((await db.doc("users/u1/trips/t1").get()).exists, true);
  assert.equal((await db.doc("destinations/new").get()).exists, true, "備份後新增的資料保留");
  assert.equal((await getAuth().getUser("backup-user")).email, "backup@example.com");
  assert.equal((await planRestore(backup, ["users"])).docs.length, 1);
});
