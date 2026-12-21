/** 啟動模擬伺服器並執行 k6（在 Firebase 模擬器裡，由 npm run test:load 呼叫）。需要先安裝 k6。 */
import { spawn } from "node:child_process";

const PORT = "3999";
const server = spawn(process.execPath, ["--max-old-space-size=256", "--import", "tsx", "tests/support/mock-server.ts"], { env: { ...process.env, PORT }, stdio: ["ignore", "ignore", "inherit"] });
let code = 1;
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 500));
    ready = await fetch(`http://localhost:${PORT}/api/ready`).then((r) => r.ok, () => false);
  }
  if (!ready) throw new Error("模擬伺服器沒有啟動");
  const k6 = spawn(process.env.K6 || "k6", ["run", "--quiet", "-e", `BASE_URL=http://localhost:${PORT}`, "tests/load/k6.js"], { stdio: "inherit" });
  code = await new Promise((resolve, reject) => { k6.on("exit", resolve); k6.on("error", () => reject(new Error("找不到 k6，請先安裝（Windows：winget install k6）"))); });
} catch (err) {
  console.error(err.message);
} finally {
  server.kill();
  process.exitCode = code ?? 1;
}
