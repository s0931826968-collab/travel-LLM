import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { config } from "./config.js";
import { childLogger } from "./logger.js";

const log = childLogger("firebase");

/**
 * 初始化 Firebase Admin SDK。
 * 憑證來源：GOOGLE_APPLICATION_CREDENTIALS 指向的服務帳戶 JSON，
 * 或設定 FIRESTORE_EMULATOR_HOST 使用本機模擬器。
 */
if (getApps().length === 0) {
  const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  initializeApp({
    projectId: config.firebaseProjectId,
    ...(usingEmulator ? {} : { credential: applicationDefault() }),
  });
  log.info(
    { projectId: config.firebaseProjectId, emulator: process.env.FIRESTORE_EMULATOR_HOST ?? null },
    "Firebase initialized",
  );
}

export const db = getFirestore();
