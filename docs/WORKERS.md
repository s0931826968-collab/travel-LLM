# 評估：後端遷移到 Cloudflare Workers

**結論：現在不遷移。** 先把前端放到 Cloudflare Pages，後端留在 Render。靜態檔案和景點目錄由 CDN 提供後，Render 休眠不再影響瀏覽，只影響登入同步與 AI，已經得到遷移的大部分好處。

## 限制與本專案的影響

| 項目 | Workers | 對本專案的影響 |
|---|---|---|
| CPU 時間 | 免費方案每次請求 10 ms；付費預設 30 秒，最多 5 分鐘 | 等 Gemini 的時間不算 CPU，但登入驗證、行程驗證和關鍵字檢索要計算。免費方案很可能不夠，須實測 |
| 記憶體 | 128 MB（免費、付費都一樣） | 目前 Node 程序啟動後約 195 MB，不能原樣搬過去 |
| 子請求 | 免費方案每次請求 50 個 | 一般問答足夠；一鍵匯入會查很多次外部 API，會超過或接近上限 |
| 每日請求 | 免費方案 100,000 次 | 目前流量足夠 |
| Node.js 相容 | 部分支援 | `firebase-admin` 的 Firestore 使用 gRPC。沒有找到官方說明可在 Workers 執行，視為不可用 |

來源（2026-12 查閱）：[Workers limits](https://developers.cloudflare.com/workers/platform/limits/)、[Pricing](https://developers.cloudflare.com/workers/platform/pricing/)、[Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/)。記憶體數字來自 [CICD.md](CICD.md#記憶體與方案) 的本機實測。

## 遷移要重寫的部分

| 模組 | 需要的修改 | 難度 |
|---|---|---|
| 路由（`app.ts`） | Express → Hono 或 Workers 原生路由；SSE 改用 `ReadableStream` | 中 |
| Firestore | Admin SDK → REST API，自行處理服務帳戶 token、交易、向量查詢 | **高** |
| 登入驗證、帳號管理 | 以 Web Crypto 驗證 JWT；停用、刪除改呼叫 Identity Toolkit REST | **高** |
| 限流、AI 同時數、用量統計 | 記憶體 → Durable Objects 或 KV | 中 |
| 排程（過期資料清理） | `setInterval` → Cron Triggers | 低 |
| Log | pino 檔案 → Workers Logs | 低 |
| Gemini | 官方 SDK 或直接用 `fetch` | 低 |

等於重寫資料存取與安全邏輯，風險最高的正是權限檢查。

## 什麼時候重新評估

符合任一項就值得再看：

- Render 的冷啟動明顯影響使用者。先比較 Render 付費方案，它不需要改程式。
- 需要跨區域低延遲。注意 Firestore 仍在單一區域，搬動後端不會縮短資料庫的延遲。
- 決定改用 D1／Vectorize，不再依賴 Firestore。

## 重新評估時的做法

1. 先做最小的驗證：一個 Worker，用 REST 驗證 Firebase token、做一次 Firestore 向量查詢，並串流 Gemini。
2. 量測 CPU 時間與記憶體；CPU p95 要低於方案上限的一半。
3. 通過後只搬 `/api/chat`，其餘留在 Render，由同一組整合測試驗證兩邊行為相同。
4. 任何一步不符合就停止，不影響現有網站。
