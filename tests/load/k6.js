/**
 * k6 負載測試。只對模擬伺服器（npm run dev:mock）執行，不要對正式網站跑：
 * Render 免費方案會被打到重啟，也會用掉真正的 AI 額度。
 *   k6 run tests/load/k6.js                     約 40 秒
 *   k6 run -e BASE_URL=http://localhost:3999 -e VUS=30 tests/load/k6.js
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { Rate } from "k6/metrics";

const BASE = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const VUS = Number(__ENV.VUS || 20);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(BASE) && __ENV.ALLOW_REMOTE !== "yes") {
  throw new Error("只允許測試本機的模擬伺服器；確定要測其他網址請加 -e ALLOW_REMOTE=yes");
}
// 忙碌（503）與限流（429）是設計中的保護行為，另外計算，不算失敗
http.setResponseCallback(http.expectedStatuses(200, 429, 503));
const aiAnswered = new Rate("ai_answered");

export const options = {
  scenarios: {
    browse: { executor: "ramping-vus", exec: "browse", startVUs: 1, stages: [{ duration: "10s", target: VUS }, { duration: "20s", target: VUS }, { duration: "5s", target: 0 }] },
    ai: { executor: "constant-arrival-rate", exec: "ai", rate: 5, timeUnit: "1s", duration: "30s", preAllocatedVUs: 20, maxVUs: 60 },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{scenario:browse}": ["p(95)<500"],
    "http_req_duration{scenario:ai}": ["p(95)<5000"],
    checks: ["rate>0.99"],
    ai_answered: ["rate>0.95"],
  },
};

export function browse() {
  const list = http.get(`${BASE}/api/destinations`);
  check(list, { "目錄 200": (r) => r.status === 200, "有景點": (r) => r.json().length > 0 });
  const one = http.get(`${BASE}/api/destinations/jp-kyoto`, { tags: { name: "detail" } });
  check(one, { "詳情 200": (r) => r.status === 200 });
  check(http.get(`${BASE}/`), { "首頁 200": (r) => r.status === 200 });
  sleep(1);
}

export function ai() {
  const r = http.post(`${BASE}/api/chat`, JSON.stringify({ message: "秋天去日本賞楓" }), { headers: { "Content-Type": "application/json" } });
  aiAnswered.add(r.status === 200 && r.body.includes("event: done"));
  check(r, { "AI 有回答或明確拒絕": (x) => (x.status === 200 && x.body.includes("event: done")) || (x.json() && x.json().code) });
}
