/** 把 OpenAPI 規格寫到 docs/openapi.json（匯入 Postman、Swagger UI 用）。用法：npm run openapi */
import { writeFile } from "node:fs/promises";
import { openApiDocument } from "../backend/openapi.js";

await writeFile("docs/openapi.json", JSON.stringify(openApiDocument(), null, 2) + "\n");
console.log("✅ docs/openapi.json");
setTimeout(() => process.exit(0), 300);
