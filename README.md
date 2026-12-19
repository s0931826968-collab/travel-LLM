# 旅途小幫手 — AI 旅遊規劃網站（LLM + RAG + Firebase）

一個用 **Google Gemini (LLM)** 搭配 **RAG（檢索增強生成）** 的旅遊網站。使用者用自然語言提問（例如「秋天想去日本賞楓，推薦哪裡？」），後端會先從 **Firebase Firestore** 的景點資料庫用向量搜尋找出相關景點，再把資料交給 Gemini 生成有根據的回答與行程建議。

## 功能

- 💬 **AI 旅遊助理**：串流回覆（逐字出現），支援多輪對話
- 🔎 **RAG 檢索**：本機產生 embedding，用 Firestore 向量搜尋 (`findNearest`) 找相關景點，回答時附上參考資料
- 🗂️ **景點資料庫**：景點、聊天紀錄都存在 Firestore，可用 API 新增景點
- 📝 **Log 系統**：終端機彩色 log + `logs/app.log`（JSON）+ `logs/error.log`；每個 API 請求都有 request id、耗時、狀態碼；RAG 命中結果與 Gemini token 用量也會記錄
- 🌿 **Git 版本控制**：專案已初始化 git，`.gitignore` 已排除金鑰、`.env`、log 檔

## 架構

```
使用者 ──► 前端 (public/)
              │  POST /api/chat (SSE 串流)
              ▼
        Express 後端 (src/server.ts)
              │
   ┌──────────┼──────────────────────┐
   ▼          ▼                      ▼
1. Embedding  2. 向量檢索             3. 生成回答
 (本機模型)    Firestore findNearest    Gemini API (串流)
              │                      │
              └──── 4. 對話紀錄寫回 Firestore (chats/)
```

| 項目 | 技術 |
|---|---|
| 後端 | Node.js 20+、TypeScript、Express 5（以 `tsx` 執行） |
| LLM | Google Gemini（`@google/genai`，預設模型 `gemini-3.5-flash-lite`） |
| Embedding | `@huggingface/transformers`，模型 `paraphrase-multilingual-MiniLM-L12-v2`（384 維，支援中文，在本機執行、不需金鑰） |
| 資料庫 / 向量庫 | Firebase Firestore（Admin SDK + Vector Search） |
| Log | pino、pino-http、pino-pretty |
| 前端 | 原生 HTML / CSS / JavaScript |

## 專案結構

```
.
├── src/
│   ├── server.ts        # Express 伺服器與 API 路由
│   ├── llm.ts           # 呼叫 Gemini、組 prompt、串流回覆
│   ├── rag.ts           # 景點資料、向量寫入與檢索
│   ├── embeddings.ts    # 本機 embedding 模型
│   ├── firebase.ts      # Firebase Admin 初始化
│   ├── logger.ts        # Log 設定（終端機 + 檔案）
│   └── config.ts        # 環境變數設定
├── scripts/seed.ts      # 把 data/destinations.json 匯入 Firestore
├── scripts/list-models.ts  # 列出可用的 Gemini 模型
├── data/destinations.json  # 範例景點資料（台、日、韓、泰、越共 12 筆）
├── public/              # 前端網頁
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

```bash
npm run seed
```

第一次執行會下載 embedding 模型（約 120MB，之後會快取）。

### 6. 啟動網站

```bash
npm run dev      # 開發模式（修改程式自動重啟）
# 或
npm start
```

打開 <http://localhost:3000>。

## 使用本機 Firestore 模擬器（不想連雲端時）

```bash
firebase emulators:start --only firestore
```

在 `.env` 加上 `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`，再執行 `npm run seed` 與 `npm run dev`。模擬器 UI 在 <http://localhost:4000>。

## 環境變數

| 變數 | 說明 | 預設值 |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API 金鑰 | — |
| `GEMINI_MODEL` | 使用的 Gemini 模型 | `gemini-3.5-flash-lite` |
| `GEMINI_THINKING_LEVEL` | 思考程度 `LOW` / `MEDIUM` / `HIGH`（部分模型支援 `MINIMAL`），越低回應越快 | `LOW` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Firebase 服務帳戶 JSON 路徑 | — |
| `FIREBASE_PROJECT_ID` | Firebase 專案 ID | — |
| `FIRESTORE_EMULATOR_HOST` | 設定後改連本機模擬器 | — |
| `EMBEDDING_MODEL` | Embedding 模型（更換後需同步修改索引維度並重新 seed） | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` |
| `RAG_TOP_K` | 每次檢索幾筆景點 | `4` |
| `PORT` | 伺服器埠號 | `3000` |
| `LOG_LEVEL` | `trace` / `debug` / `info` / `warn` / `error` | `info` |
| `LOG_DIR` | Log 檔資料夾 | `./logs` |

## API

| 方法 | 路徑 | 說明 |
|---|---|---|
| `GET` | `/api/health` | 健康檢查 |
| `GET` | `/api/destinations` | 列出所有景點 |
| `POST` | `/api/destinations` | 新增景點（會自動產生向量） |
| `POST` | `/api/chat` | AI 對話，回傳 Server-Sent Events 串流 |

**新增景點範例：**

```bash
curl -X POST http://localhost:3000/api/destinations \
  -H "Content-Type: application/json" \
  -d '{"name":"日月潭","country":"台灣","city":"南投縣","tags":["湖泊","單車","纜車"],"bestSeason":"秋冬","budget":"中","description":"台灣最大的天然湖泊，可環湖騎單車、搭遊艇與纜車。","tips":["假日遊艇碼頭人多"]}'
```

**聊天 API：**

請求：
```json
{ "sessionId": "可省略", "message": "秋天想去日本賞楓", "history": [] }
```

串流事件依序為：
- `sources`：檢索到的景點清單與 `sessionId`
- `delta`：回答文字片段（多次）
- `done`：結束，附上 token 用量
- `error`：發生錯誤時

## Firestore 資料結構

```
destinations/{id}
  name, country, city, tags[], bestSeason, budget, description, tips[]
  text        # 組合後拿去做 embedding 的文字
  embedding   # Vector(384)
  updatedAt

chats/{sessionId}
  updatedAt
  messages/{autoId}
    question, answer, sources[], model, stopReason, usage, createdAt
```

## Log 功能

| 位置 | 內容 |
|---|---|
| 終端機 | 彩色、易讀格式 |
| `logs/app.log` | 所有 log，每行一筆 JSON |
| `logs/error.log` | 只記錄 error 以上 |

記錄的內容包括：
- **HTTP 請求**：method、路徑、狀態碼、耗時、`x-request-id`（回應 header 也會帶，方便追查）
- **RAG**：查詢文字、檢索耗時、命中的景點與距離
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
git remote add origin https://github.com/你的帳號/travel-rag.git
git push -u origin main
```

> ⚠️ `.env`、`serviceAccountKey*.json`、`logs/` 已在 `.gitignore` 中，請勿手動加入版本控制。

## 自訂與延伸

- **新增景點**：編輯 `data/destinations.json` 後重新 `npm run seed`（同 id 會覆寫），或呼叫 `POST /api/destinations`。
- **調整 AI 的語氣與規則**：修改 `src/llm.ts` 的 `SYSTEM_PROMPT`。
- **回應逾時**：單次回答超過 90 秒會中止並提示使用者重試；使用者關閉頁面時也會中止請求（`src/server.ts`）。
- **更換 Gemini 模型**：設定 `GEMINI_MODEL`（`npm run models` 可查詢）。預設的 `gemini-3.5-flash-lite` 回應最快（實測第一個字約 0.5 秒）；一般 Flash 模型推理較強，但實測光是第一個字就要 10 秒以上。

## 費用說明

- Embedding 在本機執行，不收費。
- Gemini API 有免費額度，超過後依 token 計費；每次對話的用量記錄在 log 與 Firestore 的 `usage` 欄位。
- Firestore 有免費額度，小型專案通常足夠。
