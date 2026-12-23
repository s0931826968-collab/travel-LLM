import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OPERATIONS, openApiDocument } from "../backend/openapi.js";

test("OpenAPI：每個路由都有寫進規格，規格裡也沒有不存在的路由", () => {
  const routes = new Set<string>();
  const scan = (file: string, prefix: string, obj: string) => {
    for (const m of readFileSync(file, "utf-8").matchAll(new RegExp(`${obj}\\.(get|post|put|delete)\\("([^"]+)"`, "g"))) routes.add(`${m[1]} ${prefix}${m[2].replace(/:(\w+)/g, "{$1}")}`);
  };
  scan("backend/app.ts", "", "app");
  scan("backend/admin.ts", "/api/admin", "router");
  scan("backend/adminUsers.ts", "/api/admin", "router");
  assert.deepEqual(OPERATIONS.map((o) => `${o.method} ${o.path}`).sort(), [...routes].sort());
});

test("OpenAPI：請求格式來自 Zod，docs/openapi.json 是最新的", () => {
  const doc = openApiDocument() as any;
  assert.equal(doc.paths["/api/chat"].post.requestBody.content["application/json"].schema.properties.message.maxLength, 2000);
  assert.deepEqual(JSON.parse(readFileSync("docs/openapi.json", "utf-8")), JSON.parse(JSON.stringify(doc)), "請執行 npm run openapi 更新 docs/openapi.json");
});
