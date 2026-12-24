import test from "node:test";
import assert from "node:assert/strict";
import { placePhotos } from "../backend/placePhotos.js";
import { wikiImages } from "../backend/sources.js";
import { DISHES, dishOf } from "../shared/dishes.js";

test("行程照片只選取可辨識的照片，保留作者、授權和位置", async (t) => {
  const responses = [
    { pages: [
      { title: "渡月橋", pageimage: "Bridge.jpg", coordinates: [{ lat: 35, lon: 135 }] },
      { title: "同名", pageimage: "Other.jpg", pageprops: { disambiguation: "" } },
      { title: "標誌", pageimage: "Icon.svg" },
    ] },
    { pages: [{ title: "File:Bridge.jpg", imageinfo: [{
      thumburl: "https://upload.wikimedia.org/bridge.jpg",
      descriptionurl: "https://commons.wikimedia.org/wiki/File:Bridge.jpg",
      extmetadata: { Artist: { value: "<b>作者</b>" }, LicenseShortName: { value: "CC BY 4.0" } },
    }] }] },
  ];
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: { headers: Record<string, string> }) => {
    urls.push(url);
    // 沒有聯絡網址的識別字串，維基每分鐘只給 10 次
    assert.match(init.headers["User-Agent"], /^[\w-]+\/[\d.]+ \(https:\/\/[^\s)]+\)$/);
    return Response.json({ query: responses.shift() });
  });
  const photos = await wikiImages(["渡月橋", "同名", "標誌", "無照片"], "zh", true);
  const query = new URL(urls[1]).searchParams;
  assert.equal(query.get("titles"), "File:Bridge.jpg");
  assert.equal(query.get("iiurlwidth"), "250");
  assert.equal(photos.get("渡月橋")?.credit, "作者");
  assert.equal(photos.get("渡月橋")?.license, "CC BY 4.0");
  assert.deepEqual(photos.get("渡月橋")?.location, { lat: 35, lng: 135 });
  for (const name of ["同名", "標誌", "無照片"]) assert.equal(photos.get(name), null);
});

test("行程照片：只有活動就是該景點時才用資料庫照片", async () => {
  const { isSamePlace } = await import("../frontend/js/lib/trip.js" as string);
  assert.equal(isSamePlace("京都", { name: "京都" }), true);
  assert.equal(isSamePlace("小樽", { name: "北海道（札幌・小樽）" }), true);
  assert.equal(isSamePlace("京都車站", { name: "京都" }), false);
});

test("料理示意圖：店名優先，再來是 AI 填的料理與介紹", () => {
  const food = (name: string, extra = {}) => dishOf({ kind: "food", name, description: "", ...extra });
  assert.equal(food("文章牛肉湯"), "牛肉湯");
  assert.equal(food("度小月擔仔麵", { dish: "壽司" }), "擔仔麵");
  assert.equal(food("嵐山 廣川", { dish: "鰻魚飯" }), "鰻魚飯");
  assert.equal(food("祇園天周", { dish: "亂填", description: "品嚐知名的天丼" }), "天婦羅");
  assert.equal(food("老四川麻辣火鍋"), "麻辣火鍋", "較長的名稱優先");
  assert.equal(food("阿霞燒肉飯"), null);
  assert.equal(food("某某餐廳"), null);
  assert.equal(dishOf({ kind: "sight", name: "拉麵博物館" }), null);
});

test("料理示意圖：直接用指定的 Commons 檔案，不查維基百科條目", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return Response.json({ query: { pages: [{ title: `File:${DISHES["壽司"]}`, imageinfo: [{ thumburl: "https://upload.wikimedia.org/s.jpg", descriptionurl: "https://commons.wikimedia.org/x", extmetadata: { Artist: { value: "作者" }, LicenseShortName: { value: "CC0" } } }] }] } });
  });
  const photos = await wikiImages(["壽司"], "zh", true, DISHES);
  assert.equal(urls.length, 1);
  assert.equal(new URL(urls[0]).hostname, "commons.wikimedia.org");
  assert.equal(photos.get("壽司")?.credit, "作者");
});

test("行程照片：查過的名稱用快取，找不到也算；查詢失敗不快取", async () => {
  const calls: string[][] = [];
  const photo = { url: "https://upload.wikimedia.org/a.jpg", credit: "作者", license: "CC0", sourceUrl: "https://commons.wikimedia.org/a" };
  const lookup = async (names: string[]) => (calls.push(names), new Map(names.map((n) => [n, n === "快取測試A" ? photo : null])));
  assert.deepEqual(await placePhotos(["快取測試A", "快取測試B"], lookup), { 快取測試A: photo, 快取測試B: null });
  assert.deepEqual(await placePhotos(["快取測試B", "快取測試A", "快取測試C"], lookup), { 快取測試A: photo, 快取測試B: null, 快取測試C: null });
  assert.deepEqual(calls, [["快取測試A", "快取測試B"], ["快取測試C"]]);
  await assert.rejects(placePhotos(["快取測試D"], async () => { throw new Error("429"); }));
  assert.deepEqual(await placePhotos(["快取測試D"], lookup), { 快取測試D: null }, "上次失敗，這次要重新查");
});
