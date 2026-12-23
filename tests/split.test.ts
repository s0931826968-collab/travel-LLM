import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createFrontend } from "../scripts/frontend-app.js";

test("前端獨立提供頁面與資源，跨來源連到 API", async (t) => {
  const origin = "http://localhost:5173";
  process.env.CORS_ORIGINS = origin;
  const { app } = await import("../backend/app.js");
  async function serve(service: typeof app) {
    const server = service.listen(0, "127.0.0.1");
    t.after(() => { server.close(); });
    await once(server, "listening");
    return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  }
  const api = await serve(app);
  const web = await serve(createFrontend(api));
  const page = await fetch(web);
  assert.ok((await page.text()).includes(`name="api-base" content="${api}"`));
  assert.ok(page.headers.get("content-security-policy")?.includes(api));
  for (const path of ["/shared/taxonomy.js", "/shared/dishes.js", "/vendor/leaflet/leaflet.js", "/vendor/lucide/lucide.min.js", "/vendor/sortablejs/Sortable.min.js"]) {
    assert.equal((await fetch(web + path)).status, 200);
    assert.equal((await fetch(api + path)).status, 404);
  }
  assert.equal((await fetch(api)).status, 404);
  assert.equal((await fetch(web + "/api/health")).status, 404);
  const health = await fetch(api + "/api/health", { headers: { Origin: origin } });
  assert.equal(health.headers.get("access-control-allow-origin"), origin);
  assert.equal((await health.json()).ok, true);
});
