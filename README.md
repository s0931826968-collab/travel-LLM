# 旅途小幫手 — AI 旅遊規劃網站（LLM + RAG + Firebase）

一個用 **Google Gemini (LLM)** 搭配 **RAG（檢索增強生成）** 的旅遊網站。使用者用自然語言提問（例如「秋天想去日本賞楓，推薦哪裡？」），後端會先從 **Firebase Firestore** 的景點資料庫用向量搜尋找出相關景點，再把資料交給 Gemini 生成有根據的回答與行程建議。

> 📘 想用同一套架構做新專案？看 [docs/LLM-README.md](docs/LLM-README.md)（架構、LLM／RAG／Firebase 設定、踩雷紀錄），開發需求可直接套用 [docs/PROJECT-PROMPT.md](docs/PROJECT-PROMPT.md) 公版 prompt。

## 功能

### 探索
- 🏠 **首頁**：大圖 Hero（Wikimedia 授權照片並標示作者）、自然語言搜尋＋目的地／日期／天數／人數／預算條件、主題分類、精選景點、當季推薦、為你推薦（依收藏、瀏覽紀錄、偏好測驗計算，並說明推薦原因）、最近瀏覽、隨機推薦
- 🌏 **依洲別探索**：亞洲（東亞、東南亞）、歐洲（西歐、中歐、南歐、北歐）、美洲（北美洲），共 17 個國家、84 個目的地；首頁有洲別卡片，探索頁有洲別分頁
- 🧭 **探索景點**：洲別、區域、國家、城市、季節、月份、主題、預算、天數、族群、標籤多條件篩選（顯示各選項數量），排序、列表／地圖切換，篩選條件保存在網址
- 📍 **景點詳情**：介紹、實用資訊（沒有資料時標示「尚無資料」，不自行捏造）、適合月份、必吃美食、天氣、地圖與附近景點、相似推薦
- 🧩 **偏好測驗**：5 題找出最適合的目的地，可一鍵產生行程
- ⚖️ **目的地比較**：最多 3 個並排比較
- ❤️ **收藏**：依國家分組、自訂收藏清單、批次加入行程

### AI 行程規劃（三欄式）
- 💬 **AI 助理**：「規劃／修改行程」與「旅遊問答」兩種模式；快捷提問；8 個快速調整按鈕（降低預算、增加美食、行程輕鬆一點、雨天備案…）；回答附上資料庫參考來源
- 🗓️ **每日行程時間軸**：拖曳排序（可跨天）、編輯／新增／刪除活動、編輯當天、新增或刪除一天、只重新規劃某一天、Undo／Redo（Ctrl+Z / Ctrl+Y）
- 🗺️ **地圖**：Leaflet + OpenStreetMap，依天數上色的編號標記，景點之間以**虛線**相連並標示為「示意連線」（不是實際路線）；點時間軸的活動會在地圖上聚焦
- 💰 **預算管理**：設定總預算、記錄實際支出、依類別的圓餅圖、AI 估算與實際花費對照、AI 省錢建議
- 🧳 **行李清單**：依目的地與季節建議項目，可勾選
- ☁️ **天氣**：Open-Meteo 16 天預報（超過範圍時清楚說明）
- 📤 **輸出**：自動儲存、複製行程、列印／另存 PDF、分享短網址（`#/s/代碼`，不含預算支出、清單與對話；訪客或伺服器連不上時，改用不需要伺服器的長網址）

### 其他
- 🌙 深色模式、RWD（桌機三欄／平板／手機分頁＋底部導覽）、鍵盤操作與螢幕閱讀器標示
- 🔎 全站搜尋（按 `/` 或 Ctrl+K）
- 📝 **Log 系統**：終端機彩色 log + `logs/app.log`（JSON）+ `logs/error.log`；每個 API 請求都有 request id、耗時、狀態碼；RAG 命中結果與 Gemini token 用量也會記錄
- 🔎 **混合檢索**：向量搜尋（Gemini Embedding + Firestore `findNearest`）之外，問題提到洲別、區域或國家時只保留該範圍的景點，並依標籤、主題、族群、預算關鍵字加權重新排序（`backend/rag.ts`）
- 🛡️ **資料真實性**：景點座標與照片只來自資料庫（OpenStreetMap／Wikimedia），而且只有活動就是該景點本身時才套用（不會把城市中心座標當成館內景點的位置），AI 給的費用與交通時間一律標示「AI 估算」；AI 行程中不在資料庫的地點，才用 OpenStreetMap Nominatim 定位，找不到就標示「無法定位」

### 會員與雲端資料
- 🔐 **用 Gmail 註冊／登入**（Firebase Authentication + Google）：第一次登入自動建立會員，不需另設密碼；登入後收藏、收藏清單、行程、預算、行李清單、偏好都存到 Firestore，換裝置也能使用
- 第一次登入時，瀏覽器中原有的訪客資料會自動合併到帳號；登出會清除這台裝置上的個人資料
- 👤 **會員中心**（`#/account`）：個人資料（大頭貼、Email、加入日期、上次登入）、自訂暱稱、行程／收藏統計、旅遊偏好、同步狀態與立即同步、匯出我的資料（JSON）、清除雲端資料、刪除帳號
- 未登入也能使用全部功能，資料只存在這個瀏覽器
- 前端不直接存取資料庫：瀏覽器把 Google 登入的 ID Token 交給後端，後端驗證後才讀寫 `users/{uid}`（Firestore 安全規則維持全部拒絕）

### 管理後台（`#/admin`）
- 🛠️ **景點新刪改查**：搜尋、依洲別篩選、新增、編輯（含月份、天數、類型、族群、標籤等欄位驗證）；儲存時自動重新產生向量，AI 回答立即使用新內容
- ⭐ **首頁精選**：決定首頁「精選目的地」顯示哪些景點與順序（最多 24 個，首頁顯示前 8 個），附首頁預覽；沒有設定時維持自動挑選
- 🗑️ **回收桶**：刪除＝移到 `destinationsTrash`（含向量），可隨時還原，不會直接刪除資料
- ✨ **一鍵匯入**：選國家（例如台灣）與數量，自動找出資料庫裡還沒有的熱門景點，勾選後一次新增。資料來自官方 API，不抓網頁：景點清單與座標取自 Wikidata（CC0），介紹取自中文維基百科導言並在末尾註明出處（CC BY-SA 4.0），城市由 OpenStreetMap 反查，照片取自 Wikimedia Commons（含作者與授權）。重複判斷：同一個 Wikidata 項目、名稱相同或只差通稱（墾丁＝墾丁國家公園）、座標相距 300 公尺內，回收桶裡的也算。最佳季節、預算、美食、小提醒沒有可靠來源，一律留空，景點管理會標示「待補資料」。搜尋約 20–40 秒，同一國家 6 小時內再搜尋會使用快取
- 📍 座標與照片不能手動輸入：按「查詢」從 OpenStreetMap、Wikimedia Commons 取得，預覽確認後才套用（含作者與授權）
- 👥 **帳號管理**：列出所有登入過的帳號與使用狀況（行程數、收藏數、今日 AI 次數、加入／最後登入時間），可以調整等級、停用／啟用、刪除帳號（需輸入對方 Email 確認），以及指派其他管理員（刪除與指派只限系統管理員）
- 📈 **系統狀態**：線上部署的版本（commit）、運作時間、記憶體、維護模式與代理設定檢查，緊急修復後用來確認新版本已上線；另有今日全站 AI 用量、回應時間、錯誤數與管理操作紀錄
- 🎚️ **等級權限**：設定訪客、一般會員、VIP 每天可用幾次 AI，以及能不能使用行程規劃、旅遊問答、匯出 PDF、分享行程
- 🔒 只有管理員可以進入（`ADMIN_EMAILS` 名單中、經 Google 驗證的 Email，或在後台被指派的帳號）；權限在後端檢查，一般會員呼叫管理 API 會得到 403

**設定管理員**：在 `.env` 加上 `ADMIN_EMAILS=你的Gmail`（多個用逗號分隔），重新啟動伺服器，用該 Gmail 登入後，帳號選單會出現「管理後台」。之後可以在「帳號管理」把其他帳號設為管理員。`ADMIN_EMAILS` 中的管理員在後台會顯示「系統管理員」，不能從後台取消。只有系統管理員可以指派管理員、刪除帳號、修改等級權限和查看操作紀錄，詳見 [docs/IAM.md](docs/IAM.md)。

### 會員等級
| 等級 | 誰 | 預設每日 AI 次數 | 預設功能 |
|---|---|---|---|
| 訪客 | 沒登入的人（依 IP 計算，IP 先加鹽雜湊再儲存） | 5 次 | 行程規劃、旅遊問答（不能匯出 PDF、分享） |
| 一般會員 | 登入的 Google 帳號（預設） | 30 次 | 全部 |
| VIP 會員 | 管理員在後台升級的帳號 | 不限 | 全部 |

- 「每日 AI 次數」是行程規劃＋旅遊問答合計，以台灣時間每天 0 點重新計算；管理員不受限制（但仍會記錄次數）
- AI 次數與 AI 功能開關由後端檢查（超過次數回 429、功能關閉回 403，不會呼叫 Gemini）；分享行程也由後端檢查；匯出 PDF 是在網頁上停用按鈕與列印
- 停用帳號會同步停用 Firebase 登入帳號並強制登出，原本的登入憑證立即失效；資料保留，可以再啟用
- 不能停用、刪除、取消自己的管理員身分；管理員要先取消管理員身分才能停用或刪除
- 另有全站每日額度（請求數、輸入與輸出 token），所有人合計，用完後 AI 暫停到隔天。VIP 與管理員也受這個額度限制
- 所有管理操作都寫入 `auditLogs`（誰、對哪個帳號、做了什麼），保留 365 天

## 架構

```
使用者 ──► 前端 (frontend/)
              │  POST /api/chat (SSE 串流)
              ▼
        Express 後端 (backend/app.ts)
              │
   ┌──────────┼──────────────────────┐
   ▼          ▼                      ▼
1. Embedding  2. 向量檢索             3. 生成回答
 Gemini API    Firestore findNearest    Gemini API (串流)
 (失敗時改用關鍵字 BM25)
```

伺服器不保存問答內容，log 也只記錄字數。會員的對話跟著行程存在自己的帳號，刪除行程或帳號時一併刪除；網站的 `#/privacy` 有給使用者看的說明。

前後端共用根目錄的 npm 依賴與 `shared/`。Express 僅提供 API。前端用 `API_BASE=https://你的後端網域 npm run build:static` 建置後，將 `dist/` 部署到 Cloudflare Pages，見 [docs/CICD.md](docs/CICD.md#前後端分離cloudflare-pages)。

| 項目 | 技術 |
|---|---|
| 後端 | Node.js 20+、TypeScript、Express 5（以 `tsx` 執行） |
| LLM | Google Gemini（`@google/genai`，預設模型 `gemini-3.5-flash-lite`） |
| Embedding | Gemini Embedding API（`gemini-embedding-001`，輸出 384 維、正規化；沿用 `GEMINI_API_KEY`）。API 失敗或逾時時自動改用記憶體內的關鍵字檢索（BM25），不載入本機模型 |
| 資料庫 / 向量庫 | Firebase Firestore（Admin SDK + Vector Search） |
| Log | pino、pino-http、pino-pretty |
| 前端 | 原生 HTML / CSS / ES Modules（不需建置），Lucide 圖示、Leaflet 地圖、SortableJS 拖曳 |
| 外部資料 | OpenStreetMap 圖磚與 Nominatim、Wikimedia Commons 照片、Open-Meteo 天氣 |
| 測試 | node:test（單元測試）、ESLint、playwright-core（瀏覽器端對端測試） |

## 專案結構

```
.
├── backend/
│   ├── server.ts        # 啟動伺服器與背景工作
│   ├── app.ts           # Express 應用程式與 API 路由
│   ├── requests.ts      # 請求內容驗證（zod）
│   ├── openapi.ts       # OpenAPI 規格
│   ├── security.ts      # 安全標頭（CSP）與 CORS
│   ├── aiBudget.ts      # 全站 AI 額度與 token 上限
│   ├── genai.ts         # Gemini 用戶端（AI_MOCK=1 時改用假回應）
│   ├── metrics.ts、alerts.ts  # 監控數據與 Webhook 告警
│   ├── audit.ts、retention.ts # 操作紀錄與過期資料清理
│   ├── catalogPublish.ts # 景點變更後重建 Cloudflare Pages
│   ├── llm.ts           # 旅遊問答：組 prompt、串流回覆
│   ├── plan.ts          # AI 行程：結構化 JSON 行程、驗證、只用資料庫座標
│   ├── geocode.ts       # OpenStreetMap Nominatim 定位（限速 1 次/秒、Firestore 快取）
│   ├── rag.ts           # 景點資料結構、向量寫入與檢索
│   ├── seedData.ts      # 讀取景點 JSON（匯入／備份用）
│   ├── auth.ts          # 驗證 Firebase ID Token（Google 登入）
│   ├── users.ts         # 會員資料：收藏、行程、第一次登入的資料合併
│   ├── shares.ts        # 分享行程的短網址
│   ├── placePhotos.ts   # 行程照片：批次查維基縮圖與快取
│   ├── embeddings.ts    # Gemini Embedding（逾時、重試、查詢快取）
│   ├── keywordSearch.ts # 關鍵字檢索 BM25（Embedding 失敗時的備援）
│   ├── shutdown.ts      # 部署或重啟時，等 AI 請求完成並結算後才關閉
│   ├── staleCache.ts    # 快取：資料庫暫時失敗時沿用上一份資料
│   ├── concurrency.ts   # AI 同時處理數上限與記憶體保護
│   ├── memory.ts        # 記憶體監控（峰值、超過警戒值寫 log）
│   ├── errors.ts        # Gemini 錯誤 → 中文訊息、暫時性錯誤判斷
│   ├── rateLimit.ts     # 簡易 API 頻率限制
│   ├── firebase.ts      # Firebase Admin 初始化
│   ├── logger.ts        # Log 設定（終端機 + 檔案）
│   └── config.ts        # 環境變數設定
├── shared/taxonomy.js   # 前後端共用：主題、族群、預算等級、季節、洲別與區域
├── scripts/
│   ├── seed.ts          # 匯入景點到 Firestore
│   ├── enrich.ts        # 取得景點座標（Nominatim）與授權照片（Wikimedia）
│   ├── migrate-v2.ts    # 資料庫 migration（先備份再合併更新）
│   ├── rollback.ts      # 從備份還原
│   ├── build-static.ts  # 建置 Cloudflare Pages 用的靜態網站
│   ├── backup.ts、restore.ts  # 完整備份與還原
│   ├── purge-legacy-chats.ts  # 刪除舊版留下的問答紀錄
│   └── list-models.ts   # 列出可用的 Gemini 模型
├── data/
│   └── destinations.json  # 景點資料的 JSON 備份（npm run export 從 Firestore 匯出）
├── frontend/
│   ├── index.html
│   ├── css/             # tokens（設計變數）、base、components、layout、pages、print
│   └── js/
│       ├── main.js      # 註冊路由
│       ├── core/        # dom、router、wake（叫醒休眠的後端）、store（本機快取）、auth（Google 登入）、cloudSync（雲端同步）、api、toast、modal
│       ├── lib/         # 篩選、推薦、格式化、行程計算、分享、markdown
│       ├── components/  # 卡片、地圖、時間軸、AI 聊天、預算、清單、天氣…
│       └── pages/       # 首頁、探索、詳情、規劃、我的行程、收藏、測驗、比較、分享
├── tests/               # 單元測試；integration/ 模擬器、e2e/ 瀏覽器、eval/ RAG 品質、load/ k6
├── firebase.json        # Firebase CLI 設定（含模擬器）
├── firestore.indexes.json  # 向量索引定義
├── firestore.rules      # Firestore 安全規則（前端禁止直接存取）
└── .env.example         # 環境變數範本
```

## 快速開始

### 1. 安裝套件

```bash
npm install
```

### 2. 申請 Gemini API Key

1. 到 [Google AI Studio](https://aistudio.google.com/apikey) 建立 API key（有免費額度）。
2. 在下一步建立的 `.env` 中填入：
   ```env
   GEMINI_API_KEY=你的金鑰
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```
3. 想確認自己能用哪些模型，可以執行：
   ```bash
   npm run models
   ```
   把列出的任一模型名稱（例如某個固定版本的 Flash / Pro）填到 `GEMINI_MODEL` 即可切換。

### 3. 建立 Firebase 專案

1. 到 [Firebase Console](https://console.firebase.google.com/) 建立專案，啟用 **Firestore Database**。
2. 專案設定 → 服務帳戶 → **產生新的私密金鑰**，把下載的 JSON 存成專案根目錄的 `serviceAccountKey.json`（已被 `.gitignore` 排除，**不要 commit**）。
3. 複製環境變數範本並填入專案 ID：
   ```bash
   cp .env.example .env
   ```
   ```env
   GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json
   FIREBASE_PROJECT_ID=你的專案ID
   ```

### 4. 建立向量索引

Firestore 向量搜尋需要先建立索引，擇一：

```bash
# 方法 A：Firebase CLI（會讀取 firestore.indexes.json）
npm install -g firebase-tools
firebase login
firebase deploy --only firestore:indexes --project 你的專案ID

# 方法 B：gcloud
gcloud firestore indexes composite create \
  --collection-group=destinations \
  --query-scope=COLLECTION \
  --field-config=field-path=embedding,vector-config='{"dimension":"384","flat":"{}"}' \
  --project=你的專案ID
```

> 索引建立需要幾分鐘。如果還沒建好就查詢，錯誤訊息（會記在 `logs/error.log`）裡會附上建立索引的連結。

### 5. 匯入景點資料

景點資料存在 Firestore 的 `destinations` 集合（資料庫是唯一來源）。新的 Firebase 專案先從 JSON 備份匯入一次：

```bash
npm run seed
```

Embedding 由 Gemini API 產生，不需要下載模型。之後修改景點請直接改 Firestore（Firebase Console 或 `POST /api/destinations`），再用 `npm run export` 更新 JSON 備份。

> **已經有舊版資料庫？** 改用 migration（見下方「資料庫 Migration」），會先備份再更新，不會刪除任何資料。

### 6. 設定 Google 登入（選用）

不設定也能使用網站，只是收藏與行程只存在瀏覽器。

1. Firebase Console → **Authentication** → **開始使用** → 登入方式 → **Google** → 啟用 → 選擇專案支援電子郵件 → 儲存。
2. 專案設定 → 一般 → 你的應用程式 → 新增**網頁應用程式**（已建立可略過），把 SDK 設定中的值填到 `.env`：
   ```env
   FIREBASE_WEB_API_KEY=...
   FIREBASE_AUTH_DOMAIN=你的專案ID.firebaseapp.com
   FIREBASE_APP_ID=...
   ```
   這些是網頁設定，本來就會出現在瀏覽器中，不是密鑰；資料存取一律經過後端驗證。
3. 部署到其他網域時，到 Authentication → 設定 → **授權網域** 加入該網域（`localhost` 預設已允許）。

### 7. 啟動網站

```bash
npm run dev:backend    # 終端機 1，API 使用 3000 埠
npm run dev:frontend   # 終端機 2，前端使用 5173 埠
```

打開 <http://localhost:5173>。後端健康檢查為 <http://localhost:3000/api/health>。

前端開發指令從終端機讀取 `API_BASE`（預設 http://localhost:3000）與 `FRONTEND_PORT`，不載入後端的 `.env`。更改前端網址時，請同步更新後端 `.env` 的 `CORS_ORIGINS`。瀏覽器測試使用 `BASE_URL`（前端，結尾加 /）及 `API_BASE`（後端）。

正式環境先設定後端 `CORS_ORIGINS` 為前端網址，再發布前端並確認連線，最後更新 API。若建置時省略 `API_BASE`，靜態主機須反向代理 `/api/*`。

## 常用指令

| 指令 | 說明 |
|---|---|
| `npm run dev` | 啟動開發用 API，等同 `npm run dev:backend` |
| `npm start` | 啟動伺服器 |
| `npm run seed` | 把景點 JSON 匯入 Firestore（新專案或從備份還原；加 `-- 檔案.json` 指定檔案） |
| `npm run export` | 把 Firestore 的景點匯出成 `data/destinations.json`（備份、版本控制） |
| `npm run enrich` | 為 Firestore 中缺座標或照片的景點補上資料（直接寫入資料庫；加 `-- --force` 全部重抓） |
| `npm run migrate:v3` | Migration v3：把查詢關鍵字搬進 Firestore（已執行過） |
| `npm run migrate` | 資料庫 migration（加 `-- --dry-run` 只預覽） |
| `npm run migrate:rollback -- backups/檔名.json` | 從備份還原 |
| `npm run typecheck` | TypeScript 型別檢查 |
| `npm run lint` | ESLint 檢查前端與測試 |
| `npm test` | 單元測試（篩選、推薦、格式化、分享、行程驗證） |
| `npm run test:smoke` | 瀏覽器冒煙測試：所有頁面 × 桌機／平板／手機（需先啟動伺服器） |
| `npm run test:e2e` | 瀏覽器端對端測試（會實際呼叫 Gemini，需先啟動伺服器） |
| `npm run test:stability` | AI 穩定性與記憶體測試：連續 20 個問題、5 個同時提問、2 次行程規劃，檢查沒有重啟、記憶體峰值 < 400 MB，結果存到 `logs/stability-LABEL.json`（會呼叫 Gemini 約 27 次；伺服器需以 `ADMIN_EMAILS=e2e-admin@example.com AI_RATE_PER_MIN=200` 啟動） |
| `npm run test:import` | 一鍵匯入測試：搜尋草稿、排除重複、新增 2 筆後不再出現、後台畫面，結束後刪除測試景點與帳號（會呼叫 2 次 Gemini embedding；伺服器需以 `ADMIN_EMAILS=e2e-admin@example.com` 啟動） |
| `npm run test:accounts` | 帳號管理測試：等級、功能開關、每日次數、指派管理員、停用、刪除與保護規則，結束後刪除測試帳號並還原等級設定（伺服器需以 `ADMIN_EMAILS=e2e-admin@example.com` 啟動，執行約 1 分鐘） |
| `npm run test:admin` | 管理後台測試：權限、新增、編輯、精選、回收桶與還原，結束後刪除測試資料（伺服器需以 `ADMIN_EMAILS=e2e-admin@example.com` 啟動） |
| `npm run test:sync` | 雲端同步測試：臨時測試帳號登入 → 資料搬移 → 同步 → 登出 → 還原，結束後刪除測試帳號（需先啟動伺服器並啟用 Authentication） |
| `npm run test:integration` | API 與備份的整合測試（Firebase 模擬器＋假 AI，不碰正式資料；需要 Java 25） |
| `npm run emulators`、`npm run dev:mock` | 啟動模擬器；再開另一個終端機，用模擬器與假 AI 執行 API，前端另行啟動 |
| `npm run test:load` | k6 負載測試（模擬器＋假 AI；需要 Java 25 與 [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/)） |
| `npm run eval:rag` | RAG 檢索品質：34 題的 Recall@4 與 MRR（唯讀） |
| `npm run eval:answers` | 回答品質與幻覺（會呼叫 Gemini，預設 8 題） |
| `npm run openapi` | 重新產生 `docs/openapi.json` |
| `npm run build:static` | 建置靜態前端到 `dist/` |
| `npm run backup` | 完整備份（所有集合與登入帳號） |
| `npm run restore -- 檔案` | 預覽還原；加 `--apply --project 專案ID` 才會寫入 |
| `npm run purge:chats` | 統計舊版問答紀錄；加 `-- --apply` 永久刪除 |
| `npm run models` | 列出可用的 Gemini 模型 |

> 瀏覽器測試預設使用本機的 Microsoft Edge；設定 `BROWSER_CHANNEL=chrome` 可改用 Chrome。截圖存在 `logs/screenshots/`。

## 部署、CI/CD 與緊急維護

- **CI**：每次推送與 Pull Request，GitHub Actions 會跑 lint、型別檢查、單元測試與啟動測試（不需要任何密鑰）。
- **CD**：部署在 [Render](https://render.com)（設定在 `render.yaml`）。main 的 CI 通過才自動部署；新版本健康檢查通過才切換流量，失敗時舊版本繼續服務。
- **緊急維護**：可以一鍵退回舊版本（Render 或 GitHub Actions「緊急操作」）、hotfix 分支快速修復、用 `MAINTENANCE_MODE` 開啟維護頁，或在後台「等級權限」立即關閉 AI。後台「系統狀態」會顯示線上版本與記憶體用量。

👉 一次性設定與各種緊急狀況的處理步驟：**[docs/CICD.md](docs/CICD.md)**

其他文件：[權限與金鑰](docs/IAM.md)、[API 規格](docs/openapi.json)、[多租戶設計](docs/SAAS.md)、[Workers 評估](docs/WORKERS.md)

## 資料庫 Migration

v2 為景點新增了欄位：`months`（適合月份）、`days`（建議天數）、`audiences`（適合族群）、`categories`（主題）、`foods`（必吃美食）、`location`（座標與來源）、`image`（照片、作者、授權）、`schemaVersion`。

```bash
npm run migrate -- --dry-run   # 只列出會變更的內容
npm run migrate                # 備份 → 合併更新
```

- 執行前會把整個 `destinations` 集合（含向量）備份到 `backups/destinations-時間.json`。
- 使用 merge 更新：只新增或更新欄位，不刪除文件，也不刪除你自己加的欄位或景點。
- 還原：`npm run migrate:rollback -- backups/destinations-時間.json`，會把每筆文件完整還原成備份時的內容。

**Embedding 改用 Gemini**（`npm run migrate:embeddings`）：原本的本機模型在第一次提問時會多佔約 500 MB 記憶體，部署在 Render 免費方案（512 MB）會被強制重啟（502）。改用 Gemini Embedding API，輸出同樣 384 維，Firestore 索引不用重建。腳本會先完整備份、舊向量保留在 `embeddingLegacy` 欄位、已轉換的略過（可重複執行）；換回舊向量：`npm run migrate:embeddings:rollback`，完整還原：`npm run migrate:rollback -- 備份檔`。

**v3**：Firestore 成為景點資料的唯一來源。原本只存在 JSON 的查詢關鍵字（`geoQuery`、`wikiTitle`、`wikiTitleEn`）寫入每個景點的 `lookup` 欄位；`npm run enrich` 改為直接讀寫資料庫；JSON 檔改由 `npm run export` 匯出。同樣先備份、只用 merge 寫入。

## 資料來源與授權

| 資料 | 來源 | 說明 |
|---|---|---|
| 地圖圖磚 | © OpenStreetMap 貢獻者（ODbL） | 地圖右下角顯示署名；遵守 [圖磚使用政策](https://operations.osmfoundation.org/policies/tiles/)，僅適合小流量使用 |
| 景點座標 | OpenStreetMap Nominatim | 伺服器端限速每秒 1 次、結果快取在 Firestore `geocache`，使用一般性的 User-Agent |
| 景點照片 | Wikimedia Commons | 每張照片都存有作者、授權與來源連結，並顯示在畫面上 |
| 餐廳的料理示意圖 | Wikimedia Commons | 餐廳沒有授權照片時，顯示代表料理的照片並標示「示意圖」；照片清單在 `shared/dishes.js`，每張都人工看過 |
| 天氣 | Open-Meteo | 免費、不需金鑰；只提供 16 天內的預報 |
| 費用、交通時間 | Gemini 估算 | 一律標示「AI 估算」，僅供參考 |

> 正式上線、流量較大時，請改用付費的圖磚與地理編碼服務。

## 使用本機 Firestore 模擬器（不想連雲端時）

需要 Java 25。開兩個終端機：

```bash
npm run emulators   # 終端機 1：Firestore 與登入模擬器
npm run dev:mock    # 終端機 2：API（假 AI，不需要任何金鑰）
npm run dev:frontend # 終端機 3：前端
```

## 環境變數

| 變數 | 說明 | 預設值 |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API 金鑰 | — |
| `GEMINI_MODEL` | 使用的 Gemini 模型 | `gemini-3.5-flash-lite` |
| `GEMINI_THINKING_LEVEL` | 旅遊問答的思考程度 `LOW` / `MEDIUM` / `HIGH`（部分模型支援 `MINIMAL`），越低回應越快 | `LOW` |
| `GEMINI_PLAN_THINKING_LEVEL` | 行程規劃的思考程度；調高可能讓行程更周到，但比較慢、用較多 token | 模型預設 |
| `GOOGLE_APPLICATION_CREDENTIALS` | Firebase 服務帳戶 JSON 路徑 | — |
| `FIREBASE_PROJECT_ID` | Firebase 專案 ID | — |
| `FIRESTORE_EMULATOR_HOST` | 設定後改連本機模擬器 | — |
| `GEMINI_EMBEDDING_MODEL` | Gemini Embedding 模型（輸出固定 384 維，對應 Firestore 索引；更換模型後要執行 `npm run migrate:embeddings -- --force`） | `gemini-embedding-001` |
| `EMBEDDING_TIMEOUT_MS`／`EMBEDDING_RETRIES` | Embedding 每次呼叫的逾時與重試次數；仍失敗就改用關鍵字檢索 | `10000`／`2` |
| `AI_MAX_CONCURRENCY`／`AI_MAX_QUEUE`／`AI_QUEUE_WAIT_MS` | AI 同時處理數、排隊上限、最久等待；超過回「目前使用人數較多」（503） | `3`／`10`／`20000` |
| `MEMORY_REJECT_MB`／`MEMORY_WARN_MB` | 記憶體超過多少 MB 暫停接受新的 AI 請求／寫警告 log | `450`／`400` |
| `AI_RATE_PER_MIN` | 每個 IP 每分鐘最多幾次 AI 請求 | `20` |
| `AI_DAILY_REQUESTS`／`AI_DAILY_INPUT_TOKENS`／`AI_DAILY_OUTPUT_TOKENS` | 全站每天的 AI 請求數、輸入與輸出 token 上限 | `500`／`3000000`／`1000000` |
| `AI_MAX_INPUT_TOKENS_CHAT`／`AI_MAX_OUTPUT_TOKENS_CHAT` | 單次問答的 token 上限 | `12000`／`4096` |
| `AI_MAX_INPUT_TOKENS_PLAN`／`AI_MAX_OUTPUT_TOKENS_PLAN` | 單次行程規劃的 token 上限 | `40000`／`24576` |
| `USAGE_RETENTION_DAYS`／`AUDIT_RETENTION_DAYS` | 使用次數、操作紀錄保留天數 | `30`／`365` |
| `SHARE_RETENTION_DAYS` | 分享連結的有效天數（從最後一次分享起算） | `365` |
| `LOG_USER_CONTENT` | `1` 時 log 記錄使用者輸入（只限本機除錯） | 關閉 |
| `CORS_ORIGINS` | 允許跨網域呼叫 API 的前端網址，逗號分隔 | 不允許 |
| `PAGES_DEPLOY_HOOK_URL` | 景點變更後觸發 Cloudflare Pages 重建 | — |
| `ALERT_WEBHOOK_URL` | Discord／Slack 告警 | 只寫 log |
| `RAG_TOP_K` | 每次檢索幾筆景點 | `4` |
| `PORT` | 伺服器埠號 | `3000` |
| `LOG_LEVEL` | `trace` / `debug` / `info` / `warn` / `error` | `info` |
| `LOG_DIR` | Log 檔資料夾 | `./logs` |
| `FIREBASE_WEB_API_KEY` | Firebase 網頁設定的 apiKey（Google 登入用；未設定則停用登入） | — |
| `FIREBASE_AUTH_DOMAIN` | Firebase 網頁設定的 authDomain | `專案ID.firebaseapp.com` |
| `FIREBASE_APP_ID` | Firebase 網頁設定的 appId | — |
| `ADMIN_EMAILS` | 管理後台的管理員 Gmail，逗號分隔（需經 Google 驗證） | — |
| `USAGE_SALT` | 訪客 IP 雜湊用的鹽（任意長字串，避免從紀錄反推 IP） | `travel-usage-專案ID` |
| `TRUST_PROXY` | 部署在 Render 等代理後面時設定（數字＝信任幾層代理），才拿得到訪客真正的 IP；本機不用設 | 不設定 |
| `MAINTENANCE_MODE` | `1` 開啟緊急維護模式：API 回 503，靜態前端仍可瀏覽，只保留 `/api/health` | 關閉 |
| `MAINTENANCE_MESSAGE` | 維護頁面顯示的說明 | 「網站維護中，請稍後再回來。」 |

## API

完整規格：`/api/openapi.json`，或 [docs/openapi.json](docs/openapi.json)。

| 方法 | 路徑 | 說明 |
|---|---|---|
| `GET` | `/api/health` | 健康檢查 |
| `GET` | `/api/destinations` | 列出所有景點（不含向量） |
| `GET` | `/api/destinations/:id` | 單一景點 |
| `POST` | `/api/chat` | 旅遊問答，回傳 Server-Sent Events 串流 |
| `POST` | `/api/plan` | 產生或修改結構化行程（JSON） |
| `POST` | `/api/geocode` | 地點名稱 → 座標（OpenStreetMap Nominatim） |
| `POST` | `/api/reverse-geocode` | 座標 → 地名（在行程地圖上點選地點時使用；OpenStreetMap Nominatim） |
| `GET` | `/api/config` | 前端設定（Firebase 網頁設定，不含密鑰） |
| `GET` | `/api/access` | 目前的等級、權限與今日 AI 使用次數（可帶也可不帶登入 token） |
| `GET` | `/api/shares/:id` | 讀取分享的行程（不用登入） |
| `GET` | `/api/me` 🔐 | 取得會員的所有資料（第一次呼叫時建立會員文件） |
| `POST` | `/api/me/import` 🔐 | 第一次登入：合併瀏覽器中的訪客資料 |
| `PUT` | `/api/me/state` 🔐 | 更新收藏、收藏清單、最近瀏覽、偏好、比較清單 |
| `PUT` | `/api/me/trips/:id` 🔐 | 新增或更新行程 |
| `DELETE` | `/api/me/trips/:id` 🔐 | 刪除行程 |
| `POST` | `/api/me/shares` 🔐 | 分享行程：存一份並回傳短網址的代碼 `{ id }`；同樣的內容會得到同一個代碼 |
| `PUT` | `/api/me/profile` 🔐 | 修改暱稱（`{ nickname: string | null }`，最多 30 字） |
| `DELETE` | `/api/me` 🔐 | 刪除自己的所有雲端資料（保留帳號） |
| `DELETE` | `/api/me/account` 🔐 | 刪除帳號：雲端資料＋Firebase 登入帳號 |

| `GET` | `/api/admin/destinations` 🛡️ | 管理後台：所有景點（含查詢設定、更新時間） |
| `POST` | `/api/admin/destinations` 🛡️ | 新增景點（`{ id, data, lookup }`，自動產生向量） |
| `PUT` | `/api/admin/destinations/:id` 🛡️ | 修改景點（保留首頁精選設定） |
| `DELETE` | `/api/admin/destinations/:id` 🛡️ | 移到回收桶 |
| `GET` | `/api/admin/trash` 🛡️ | 回收桶列表 |
| `POST` | `/api/admin/trash/:id/restore` 🛡️ | 從回收桶還原 |
| `PUT` | `/api/admin/featured` 🛡️ | 設定首頁精選與順序（`{ ids: [...] }`） |
| `POST` | `/api/admin/lookup` 🛡️ | 從 OpenStreetMap／維基百科查座標與照片（只回傳預覽） |
| `GET` | `/api/admin/system` 🛡️ | 系統狀態：部署版本、記憶體、維護模式、代理與 IP 判斷 |
| `POST` | `/api/admin/import/preview` 🛡️ | 一鍵匯入：找出資料庫裡還沒有的景點草稿（`{ country, count?, exclude? }`，只回傳預覽；新增走 `POST /api/admin/destinations`） |
| `GET` | `/api/admin/users` 🛡️ | 帳號列表與使用狀況 |
| `PUT` | `/api/admin/users/:uid` 🛡️ | 修改等級／管理員／停用（`{ tier?, isAdmin?, disabled? }`） |
| `DELETE` | `/api/admin/users/:uid` 🛡️ | 刪除帳號與雲端資料（`{ confirmEmail }` 必須等於對方 Email） |
| `GET` | `/api/admin/tiers` 🛡️ | 讀取等級權限 |
| `PUT` | `/api/admin/tiers` 🛡️ | 儲存等級權限（約 30 秒內全站生效） |

🔐 需要 `Authorization: Bearer <Firebase ID Token>`；後端只使用 token 裡的 uid，無法讀寫別人的資料。會員 API 每分鐘 240 次。
🛡️ 另外需要是管理員，否則回 403；管理 API 每分鐘 120 次。`/api/plan`、`/api/chat` 可以附上登入 token，依會員等級計算次數。

AI 相關 API 每個 IP 每分鐘 20 次，定位 API 每分鐘 120 次。

**行程 API：**

```json
// 新行程
{ "request": "京都三天，喜歡寺廟和美食", "days": 3, "travelers": 2, "budget": 60000, "startDate": "2027-04-01" }
// 修改既有行程
{ "request": "行程輕鬆一點", "currentPlan": { ... }, "instruction": "每天減少景點數量" }
// 只重新規劃第 2 天（其他天原樣保留）
{ "request": "重新規劃 Day 2", "currentPlan": { ... }, "instruction": "換成不同的景點", "regenerateDay": 2 }
```

回應 `{ plan, text, model, sources }`。`plan` 的每天有 `activities`（時間、名稱、類型、停留時間、估算費用、交通方式）；座標只會在活動對應到資料庫景點時填入，其餘由前端再用 `/api/geocode` 定位。Gemini 忙碌（503）時會自動重試一次。

**新增景點範例：**

```bash
curl -X POST http://localhost:3000/api/destinations \
  -H "Content-Type: application/json" \
  -d '{"name":"日月潭","country":"台灣","city":"南投縣","tags":["湖泊","單車","纜車"],"bestSeason":"秋冬","budget":"中","description":"台灣最大的天然湖泊，可環湖騎單車、搭遊艇與纜車。","tips":["假日遊艇碼頭人多"]}'
```

**聊天 API：**

請求：
```json
{ "message": "秋天想去日本賞楓", "history": [] }
```

有行程時可以加上 `"trip": { "destination": "京都", "outline": "Day 1 清水寺…" }`：給 AI 參考，但不參與景點檢索。

串流事件依序為：
- `sources`：檢索到的景點清單
- `delta`：回答文字片段（多次）
- `done`：結束，附上 token 用量
- `error`：發生錯誤時

## Firestore 資料結構

Firestore 是文件資料庫：「集合（collection）」相當於資料表，「文件（document）」相當於一筆資料。集合不需要事先建立，第一次寫入時自動產生。

| 集合 | 一筆資料代表 | 文件 id | 寫入者 |
|---|---|---|---|
| `destinations` | 一個景點 | 景點代碼，例如 `jp-kyoto` | `npm run seed`、`npm run enrich`、管理後台 |
| `destinationsTrash` | 管理後台刪除的景點（可還原） | 景點代碼 | 管理後台 |
| `users` | 一位會員 | Firebase Auth 的 uid | 會員 API（登入後） |
| `users/{uid}/trips` | 會員的一個行程 | 行程 id | 會員 API |
| `geocache` | 一個地點的定位結果快取 | 查詢字串的 SHA-1 | `POST /api/geocode`、`/api/reverse-geocode` |
| `settings` | 網站設定；`settings/tiers` 是等級權限 | 設定名稱 | 管理後台 |
| `usage` | 一個人一天的 AI 使用次數；`日期_global` 是全站合計 | `日期_u_uid`、`日期_g_IP雜湊`、`日期_global` | `/api/plan`、`/api/chat` |
| `auditLogs` | 一次管理操作 | 自動產生 | 管理 API |
| `shares` | 一份分享出去的行程 | 短網址的代碼（10 個字，猜不到） | `POST /api/me/shares` |

`chats` 是舊版的問答紀錄，現在不再寫入，用 `npm run purge:chats` 清除。

```
destinations/{id}
  name, country, city, tags[], bestSeason, budget, description, tips[]
  months[], days{min,max}, audiences[], categories[], foods[]
  location{lat,lng,displayName,source,sourceUrl}    # OpenStreetMap
  image{url,credit,license,sourceUrl}               # Wikimedia Commons
  featured, featuredOrder                           # 首頁精選（管理後台設定）
  lookup{geoQuery,wikiTitle,wikiTitleEn,wikidata?}  # 給 npm run enrich 用，不在公開 API；wikidata＝一鍵匯入的來源項目
  text, embedding(Vector 384)                       # RAG 檢索用（Gemini Embedding）
  embeddingModel                                    # 產生向量的模型，例如 gemini-embedding-001
  embeddingLegacy?, embeddingLegacyModel?           # 遷移前的舊向量（還原用）
  schemaVersion(3), updatedAt

users/{uid}
  profile{name,email,picture,nickname}
  favorites[]                  # 收藏的景點 id
  lists[{id,name,ids[]}]       # 自訂收藏清單
  recent[{id,at}]              # 最近瀏覽
  prefs{styles,budget,days,companion,month} | null   # 偏好測驗結果
  compare[]                    # 比較中的景點（最多 3 個）
  createdAt, updatedAt, lastLoginAt
  tier("normal"|"vip"), isAdmin, disabled   # 帳號管理設定（沒有欄位＝一般會員、非管理員、啟用）
  trips/{tripId}
    id, name, autoName, startDate, travelers, createdAt, updatedAt, serverUpdatedAt
    plan{destination,destinationId,duration,summary,tips[],estimatedBudget,days[{day,title,activities[]}]}
    budget{total, expenses[{id,category,label,amount,at}]}
    checklist[{id,text,done}]
    messages[{id,role,content,sources,mode,at}]   # 規劃頁的 AI 對話（最多保留 60 則）

geocache/{sha1}
  query, area, result, createdAt

settings/tiers
  policies{guest,normal,vip:{aiPerDay(number|null=不限), features{plan,chat,pdf,share}}}, updatedAt, updatedBy

usage/{YYYY-MM-DD}_{key}
  count, key, uid(訪客為 null), day, updatedAt

shares/{代碼}
  uid, trip{name,startDate,travelers,plan}, sharedAt, expireAt   # 分享當下的行程；清除雲端資料或刪除帳號時一併刪除
```

## Log 功能

| 位置 | 內容 |
|---|---|
| 終端機 | 彩色、易讀格式 |
| `logs/app.log` | 所有 log，每行一筆 JSON |
| `logs/error.log` | 只記錄 error 以上 |

記錄的內容包括：
- **HTTP 請求**：method、路徑、狀態碼、耗時、`x-request-id`（回應 header 也會帶，方便追查）
- **RAG**：查詢字數、檢索耗時、命中的景點與距離
- **Gemini**：耗時、模型版本、token 用量、結束原因（被安全機制擋下時會記 warn）
- **錯誤**：完整 stack trace

常用查詢：

```bash
tail -f logs/app.log                       # 即時查看
grep '"module":"rag"' logs/app.log         # 只看 RAG 檢索
grep '"level":50' logs/app.log             # 只看錯誤
```

`authorization`、`cookie` header 會自動遮蔽，不會寫進 log。

## Git 使用方式

專案已初始化 git 並完成第一次 commit。常用指令：

```bash
git status                 # 查看修改了哪些檔案
git add .                  # 加入所有修改
git commit -m "說明這次改了什麼"
git log --oneline --graph  # 查看 commit 歷史
```

推到 GitHub：

```bash
git remote add origin https://github.com/你的帳號/travel-LLM.git
git push -u origin main
```

> 如果 push 出現 `GH007: Your push would publish a private email address`，請到 GitHub → Settings → Emails 取得 `…@users.noreply.github.com` 地址，執行 `git config user.email "那個地址"` 後再 commit；或關閉「Block command line pushes that expose my email」。

> ⚠️ `.env`、`serviceAccountKey*.json`、`logs/` 已在 `.gitignore` 中，請勿手動加入版本控制。

## 自訂與延伸

- **新增景點**：呼叫 `POST /api/destinations`（會自動產生向量）；要自動補座標與照片，在 Firestore 該景點加上 `lookup` 欄位後執行 `npm run enrich`，最後 `npm run export` 更新 JSON 備份。
- **調整 AI 的語氣與規則**：問答在 `backend/llm.ts` 的 `SYSTEM_PROMPT`，行程在 `backend/plan.ts` 的 `SYSTEM`。
- **新增主題分類**：修改 `shared/taxonomy.js`（前後端共用）。
- **設計樣式**：顏色、字級、間距、圓角、陰影都在 `frontend/css/tokens.css`。
- **回應逾時**：單次回答超過 90 秒會中止並提示使用者重試；使用者關閉頁面時也會中止請求（`backend/server.ts`）。
- **更換 Gemini 模型**：設定 `GEMINI_MODEL`（`npm run models` 可查詢）。預設的 `gemini-3.5-flash-lite` 回應最快（實測第一個字約 0.5 秒）；一般 Flash 模型推理較強，但實測光是第一個字就要 10 秒以上。

## 費用說明

- Embedding 使用 Gemini API（`gemini-embedding-001`），在免費額度內不收費；使用者問題的向量有快取，同樣的問題不會重複呼叫。
- Gemini API 有免費額度，超過後依 token 計費；每次的用量記錄在 log，全站每日合計在 Firestore 的 `usage/日期_global`。達到 `AI_DAILY_*` 上限後會停止呼叫 Gemini。
- Firestore 有免費額度，小型專案通常足夠。

### 中英語系（i18n）

網站公開介面可於導覽列選擇繁體中文（預設）或 English；偏好存於瀏覽器 `travel.locale`，亦可透過網址 `?lang=zh-TW` 或 `?lang=en` 指定。切換會保留目前路由並重新載入頁面；行程規劃／管理頁會提醒未送出資料可能遺失。

- 前端字典：`frontend/js/locales/en.js`，共用翻譯及插值：`frontend/js/core/i18n.js`。新增語系時擴充字典及支援語言清單。
- AI 聊天及行程規劃 API 接受選填的 `language`（`zh-TW` 或 `en`）；未指定仍使用繁體中文。兩端均需部署才可啟用完整效果。
- 英文景點名稱是展示與搜尋別名，不改寫資料庫的原始內容、景點 ID、收藏、既有行程或 AI 用量。原始景點介紹、使用者輸入及既有 AI 內容保留原文，管理後台暫維持中文。
