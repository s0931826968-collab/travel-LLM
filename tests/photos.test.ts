import test from "node:test";
import assert from "node:assert/strict";
import { wikiImages } from "../backend/sources.js";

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
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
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
