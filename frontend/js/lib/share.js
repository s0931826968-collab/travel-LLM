import { translateUi } from "../core/i18n.js";
/**
 * 行程分享連結，有兩種：
 *  - 短網址 #/s/{代碼}：行程存在伺服器（backend/shares.ts），會員分享時用這種
 *  - 長網址 #/share/{壓縮後的行程}：整份行程放在網址的 # 後面，不需要伺服器。
 *    訪客或伺服器連不上時用它；以前分享出去的連結也是這種，要一直能打開
 * 兩種都只包含行程內容，不包含預算支出、行李清單與聊天紀錄。
 */
const toB64Url = (bytes) => {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64Url = (s) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export function shareablePayload(trip) {
  return { v: 1, name: trip.name, startDate: trip.startDate, travelers: trip.travelers, plan: trip.plan };
}

export async function encodeTrip(trip) {
  const json = new TextEncoder().encode(JSON.stringify(shareablePayload(trip)));
  return toB64Url(await pipe(json, new CompressionStream("deflate-raw")));
}

export async function decodeTrip(code) {
  const bytes = await pipe(fromB64Url(code), new DecompressionStream("deflate-raw"));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (data?.v !== 1 || !data.plan?.days) throw new Error(translateUi("分享連結格式不正確"));
  return data;
}

const baseUrl = () => `${location.origin}${location.pathname}`;
export const shortShareUrl = (id) => `${baseUrl()}#/s/${id}`;
export const longShareUrl = async (trip) => `${baseUrl()}#/share/${await encodeTrip(trip)}`;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 使用系統分享，不支援時複製到剪貼簿；回傳 "shared" | "cancelled" | "copied" | "failed" */
export async function shareOrCopy({ title, text, url }) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelled";
    }
  }
  return (await copyText(url)) ? "copied" : "failed";
}
