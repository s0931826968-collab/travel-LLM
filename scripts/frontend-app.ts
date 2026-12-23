import express from "express";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { securityHeaders } from "../shared/headers.js";
import { assets } from "./frontend-assets.js";

export function createFrontend(apiOrigin: string) {
  if (!/^https?:\/\//.test(apiOrigin) || new URL(apiOrigin).origin !== apiOrigin) {
    throw new Error("API_BASE 必須是 HTTP(S) 來源網址，不含路徑");
  }
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set(securityHeaders({ apiOrigin }));
    next();
  });
  app.get(["/", "/index.html"], async (_req, res) => {
    const html = await readFile("frontend/index.html", "utf8");
    res.send(html.replace('name="api-base" content=""', `name="api-base" content="${apiOrigin}"`));
  });
  app.use(express.static("frontend", { index: false }));
  for (const f of ["taxonomy.js", "dishes.js"]) app.get(`/shared/${f}`, (_req, res) => res.sendFile(resolve("shared", f)));
  for (const [src, dst] of assets) {
    const file = resolve("node_modules", src);
    if (dst.endsWith("/images")) app.use("/vendor/" + dst, express.static(file));
    else app.get("/vendor/" + dst, (_req, res) => res.sendFile(file));
  }
  return app;
}
