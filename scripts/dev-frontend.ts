import { createFrontend } from "./frontend-app.js";

const apiOrigin = (process.env.API_BASE || "http://localhost:3000").replace(/\/+$/, "");
const port = Number(process.env.FRONTEND_PORT || 5173);
const app = createFrontend(apiOrigin);
app.listen(port, "localhost", () => console.log(`前端 http://localhost:${port} → API ${apiOrigin}`));
