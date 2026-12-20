# LLM 專案開發手冊（架構＋設定＋踩雷紀錄）

> 以「旅途小幫手」（AI 旅遊規劃網站）為範例，整理一套**可重複使用**的 LLM + RAG + Firebase 網站架構。
> 下次做新專案時：先看「新專案檢查清單」，再把 [`PROJECT-PROMPT.md`](PROJECT-PROMPT.md) 的公版 prompt 填一填丟給 AI。

## 目錄

1. [整體架構](#1-整體架構)
2. [技術選型與理由](#2-技術選型與理由)
3. [專案結構（可直接照抄）](#3-專案結構可直接照抄)
4. [LLM 設定：Google Gemini](#4-llm-設定google-gemini)
5. [RAG 設定：Gemini Embedding + Firestore 向量搜尋](#5-rag-設定gemini-embedding--firestore-向量搜尋)
6. [讓 AI 不亂編：防幻覺設計](#6-讓-ai-不亂編防幻覺設計)
7. [Firebase 設定：資料庫、權限、Google 登入](#7-firebase-設定資料庫權限google-登入)
8. [資料管線：匯入、補資料、匯出、Migration](#8-資料管線匯入補資料匯出migration)
9. [Log、限流、錯誤處理](#9-log限流錯誤處理)
10. [前端架構（不用建置工具）](#10-前端架構不用建置工具)
11. [測試](#11-測試)
12. [踩雷紀錄（Windows／Gemini／Firebase／GitHub）](#12-踩雷紀錄)
13. [新專案檢查清單](#13-新專案檢查清單)

---

## 1. 整體架構

```
┌──────────────────────── 瀏覽器（public/） ────────────────────────┐
│  原生 ES Modules：hash 路由、頁面、元件、localStorage 快取           │
│  Google 登入（Firebase Auth SDK）→ 取得 ID Token                     │
└───────────────┬──────────────────────────────────────────────────┘
                │  fetch /api/*（SSE 串流、JSON、Authorization: Bearer）
┌───────────────▼──────────── Express 後端（src/） ──────────────────┐
│  rateLimit → zod 驗證 → 路由                                         │
│  ├─ /api/chat   問答：RAG 檢索 → Gemini 串流 → 寫入對話紀錄           │
│  ├─ /api/plan   結構化 JSON 行程：RAG → Gemini(JSON Schema) → 驗證    │
│  ├─ /api/me/*   會員資料：驗證 ID Token → users/{uid}                 │
│  └─ /api/geocode、/api/destinations …                               │
└──┬─────────────┬─────────────────┬──────────────────┬──────────────┘
   │             │                 │                  │
   ▼             ▼                 ▼                  ▼
Gemini Embedding Firestore          Google Gemini       外部免費 API
(失敗→關鍵字BM25) 資料＋向量索引     (@google/genai)     OSM Nominatim / Wikimedia / Open-Meteo
384 維            findNearest
```

**三個核心原則**

1. **所有密鑰只在後端**：Gemini 金鑰、服務帳戶 JSON 都在 `.env`／後端；前端只拿得到「非密鑰」的設定。
2. **前端不直接碰資料庫**：Firestore 安全規則全部拒絕，讀寫一律經過後端（後端驗證身分後才用 Admin SDK 存取）。
3. **AI 只負責「文字與規劃」，事實資料來自資料庫**：座標、照片、評分這類事實不讓 AI 產生。

---

## 2. 技術選型與理由

| 層 | 選擇 | 理由 |
|---|---|---|
| 後端 | Node.js 20+、TypeScript、Express 5、以 `tsx` 執行 | 不用編譯步驟，`tsx watch` 改檔自動重啟 |
| 驗證 | zod | 請求內容、AI 回傳的 JSON 都用同一套 schema 驗證 |
| LLM | Google Gemini（`@google/genai`） | 有免費額度；支援串流、思考等級、JSON Schema 結構化輸出 |
| Embedding | Gemini Embedding API（`gemini-embedding-001`，`outputDimensionality: 384`） | 伺服器不載入模型，記憶體小，部署在 512 MB 免費方案也不會爆；沿用 `GEMINI_API_KEY`；失敗時改用關鍵字 BM25 |
| 資料庫 | Firebase Firestore（Admin SDK） | 免架伺服器，內建向量搜尋 `findNearest` |
| 登入 | Firebase Authentication（Google） | 前端拿 ID Token，後端 `verifyIdToken` |
| Log | pino + pino-http + pino-pretty | 終端機彩色＋JSON 檔案，request id、耗時 |
| 前端 | 原生 HTML/CSS/ES Modules | 不需要 webpack/vite；套件從 `node_modules` 直接掛成靜態檔 |
| 前端套件 | Lucide（圖示）、Leaflet（地圖）、SortableJS（拖曳） | 都有 UMD 版，`<script>` 直接載入 |
| 測試 | `node:test`（用 tsx 跑）、ESLint、playwright-core | playwright-core 不下載瀏覽器，直接用本機 Edge／Chrome |

---

## 3. 專案結構（可直接照抄）

```
.
├── src/
│   ├── server.ts        # Express：中介層、路由、錯誤處理
│   ├── config.ts        # 讀 .env，集中所有設定與集合名稱
│   ├── logger.ts        # pino：終端機 + logs/app.log + logs/error.log
│   ├── firebase.ts      # Admin SDK 初始化（支援模擬器）
│   ├── auth.ts          # 驗證 Firebase ID Token 的 middleware
│   ├── embeddings.ts    # Gemini Embedding（逾時、重試）
│   ├── keywordSearch.ts # 關鍵字 BM25（Embedding 失敗時的備援）
│   ├── rag.ts           # 資料 schema、文件文字、向量寫入、混合檢索
│   ├── llm.ts           # 問答：system prompt、串流
│   ├── plan.ts          # 結構化輸出：JSON Schema、驗證、修正
│   ├── errors.ts        # Gemini 錯誤 → 中文訊息、可重試判斷
│   ├── rateLimit.ts     # 簡易每 IP 限流
│   └── users.ts         # 會員資料存取
├── shared/              # 前後端共用（分類、常數），純 JS + .d.ts
├── scripts/             # seed / export / enrich / migrate / rollback / list-models
├── data/                # 資料 JSON 備份（由 export 產生）
├── public/
│   ├── index.html
│   ├── css/             # tokens.css（設計變數）、base、components、layout、pages、print
│   └── js/{core,lib,components,pages}/
├── tests/               # *.test.js / *.test.ts；tests/e2e/ 瀏覽器測試
├── docs/                # 本手冊、公版 prompt
├── .env.example         # 環境變數範本（真正的 .env 不進 git）
├── firestore.rules      # 全部拒絕
├── firestore.indexes.json  # 向量索引
└── eslint.config.js
```

**package.json scripts（範本）**

```json
{
  "dev": "tsx watch src/server.ts",
  "start": "tsx src/server.ts",
  "typecheck": "tsc --noEmit",
  "lint": "eslint public/js shared tests",
  "test": "tsx --test tests/*.test.js tests/*.test.ts",
  "seed": "tsx scripts/seed.ts",
  "export": "tsx scripts/export.ts",
  "enrich": "tsx scripts/enrich.ts",
  "migrate": "tsx scripts/migrate-v2.ts",
  "migrate:rollback": "tsx scripts/rollback.ts",
  "models": "tsx scripts/list-models.ts"
}
```

**.gitignore 必備**

```
node_modules/
.env
logs/
*.log
serviceAccountKey*.json
backups/
.cache/
```

---

## 4. LLM 設定：Google Gemini

### 4.1 申請金鑰

1. 到 <https://aistudio.google.com/apikey> 建立 API key（綁一個 Google Cloud 專案，有免費額度）。
2. 寫進 `.env`（**不要**寫進程式碼或前端）：

```env
GEMINI_API_KEY=你的金鑰
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_THINKING_LEVEL=LOW
```

3. 安裝：`npm install @google/genai`

### 4.2 選模型（實測心得）

| 模型 | 第一個字出現時間 | 適合 |
|---|---|---|
| `gemini-3.5-flash-lite` | 約 0.4–0.5 秒 | **預設**：聊天、結構化行程，夠聰明又快 |
| 一般 Flash | 10 秒以上（曾到 38 秒） | 需要較深推理時再用 |
| `gemini-2.5-flash` | — | 新帳號會回 404「no longer available to new users」 |
| `gemini-flash-latest` | — | 不存在，404 |

> 模型會更新，**先跑 `npm run models` 看自己的金鑰能用哪些**（腳本：`ai.models.list()` 列出名稱）。

### 4.3 初始化

```ts
import { GoogleGenAI, ThinkingLevel, ApiError } from "@google/genai";
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
```

### 4.4 串流問答（SSE 推到前端）

```ts
const stream = await ai.models.generateContentStream({
  model: config.geminiModel,
  contents: [
    ...history.map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })),
    { role: "user", parts: [{ text: `<documents>\n${docs}\n</documents>\n\n使用者問題：${question}` }] },
  ],
  config: {
    systemInstruction: SYSTEM_PROMPT,
    thinkingConfig: { thinkingLevel: "LOW" as ThinkingLevel }, // 越低越快
    abortSignal: signal,                                        // 逾時或使用者離開就中止
  },
});
for await (const chunk of stream) {
  if (chunk.text) onText(chunk.text);                 // 推給前端
  // chunk.usageMetadata：promptTokenCount / candidatesTokenCount / thoughtsTokenCount → 記到 log
  // chunk.promptFeedback?.blockReason：被安全機制擋下時，自己回一句說明
}
```

重點：
- Gemini 的角色是 `user` / `model`（不是 assistant）。
- `thinkingLevel`：`LOW` 最實用；部分模型不支援 `MINIMAL`。
- **一定要設逾時**：`AbortSignal.any([AbortSignal.timeout(90_000), clientAbort.signal])`，並在 `req.on("close")` 時中止，否則使用者會看到「卡住」。

**後端 SSE 寫法**

```ts
res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
send("sources", docs);                      // 先送參考資料
await streamAnswer(..., (d) => send("delta", { text: d }), signal);
send("done", { usage });                    // 或 send("error", { error: 中文訊息 })
res.end();
```

### 4.5 結構化輸出（讓 AI 回傳 JSON）

```ts
const response = await ai.models.generateContent({
  model: config.geminiModel,
  contents: [{ role: "user", parts: [{ text: prompt }] }],
  config: {
    systemInstruction: SYSTEM,
    responseMimeType: "application/json",
    responseJsonSchema: RESPONSE_SCHEMA,   // 標準 JSON Schema；可用 type: ["string","null"]
    abortSignal: signal,
  },
});
const plan = PlanSchema.safeParse(JSON.parse(response.text ?? ""));  // 一定要再用 zod 驗證
```

- JSON Schema 裡**不要**放你不希望 AI 填的欄位（例如座標、圖片），這些由後端補。
- 驗證失敗時回傳 AI 的文字，前端顯示「沒能整理成格式」，不要讓頁面壞掉。
- 「修改既有結果」：把目前的 JSON 和指令一起送，system prompt 寫明「只改要求的部分，其他保持原樣」。

### 4.6 錯誤處理（中文訊息）

| 狀態 | 意思 | 給使用者的訊息 |
|---|---|---|
| 400/401/403 | 金鑰錯誤或請求無效 | 請檢查 GEMINI_API_KEY 與 GEMINI_MODEL |
| 404 | 模型不存在／不開放 | 請檢查 GEMINI_MODEL（npm run models） |
| 429 | 太頻繁或超過免費額度 | 請稍後再試 |
| 500/503 | Gemini 忙碌（「high demand」） | **自動重試一次**（等 1.5 秒），再失敗才提示 |
| TimeoutError | 我們自己設的逾時 | AI 回應逾時，請再試一次 |

```ts
export const isTransient = (err: unknown) => err instanceof ApiError && (err.status === 500 || err.status === 503);
```

### 4.7 System prompt 寫法（範本）

```
你是「{產品名}」，一個{角色}，使用繁體中文（台灣）回答。

每次提問時，系統會在 <documents> 中附上從資料庫檢索到的資料。請遵守：
1. 優先根據 <documents> 回答；提到資料庫中的項目時用【名稱】標示（前端會轉成連結）。
2. 資料庫沒有的資訊可以用一般知識補充，但要明確說明「這部分不在我們的資料庫中」，並提醒使用者再確認。
3. 不要編造具體價格、電話、營業時間、評分。
4. 回答精簡實用，適度條列。
```

---

## 5. RAG 設定：Gemini Embedding + Firestore 向量搜尋

### 5.1 Embedding（Gemini API）

```ts
const res = await ai.models.embedContent({
  model: "gemini-embedding-001",
  contents: [text],                       // 一次可以多筆
  config: {
    taskType: "RETRIEVAL_DOCUMENT",        // 使用者問題用 RETRIEVAL_QUERY
    outputDimensionality: 384,
    abortSignal: AbortSignal.timeout(10_000),
  },
});
const v = res.embeddings![0].values!;
const n = Math.hypot(...v);
const vector = v.map((x) => x / n);       // 縮減維度後要自己正規化
```

- **不要用本機模型**（`@huggingface/transformers`）：第一次使用就多佔約 500 MB 記憶體，部署在 Render 免費方案（512 MB）會被強制重啟。
- 要有逾時、有限次數重試（429／5xx）；仍失敗就改用記憶體內的關鍵字 BM25 檢索（中文用二元組分詞），見本專案 `src/keywordSearch.ts`、`src/rag.ts`。
- **換模型 = 換向量**：寫可回復的 migration 重新產生全部向量（本專案 `npm run migrate:embeddings`）；維度不同時還要改索引。

### 5.2 寫入 Firestore

把「拿來做 embedding 的文字」也存起來，方便除錯：

```ts
await ref.set({ ...data, text, embedding: FieldValue.vector(vector), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
```

**文件文字（toDocumentText）**：把所有可搜尋的資訊組成一段中文，例如：

```
景點：京都（日本・京都府）
地區：亞洲・東亞
標籤：寺廟、文化、賞楓
主題：歷史文化、賞花賞楓
適合月份：3、4、11 月
介紹：…
```

> 想讓使用者用某種說法查到（例如「歐洲」「北歐」），那個詞就要出現在文件文字裡。

### 5.3 建立向量索引（只要一次）

```bash
gcloud firestore indexes composite create \
  --collection-group=destinations --query-scope=COLLECTION \
  --field-config=field-path=embedding,vector-config='{"dimension":"384","flat":"{}"}' \
  --project=你的專案ID
```

- 可以在 **Google Cloud Shell**（Firebase/GCP Console 右上角的終端機圖示）執行，不用在本機裝 gcloud。
- 回 `ALREADY_EXISTS` 代表已經建好，沒問題。
- 也可以寫在 `firestore.indexes.json` 用 `firebase deploy --only firestore:indexes`。

### 5.4 查詢＋混合檢索

```ts
const snap = await col.findNearest({
  vectorField: "embedding", queryVector, limit: topK * 6,
  distanceMeasure: "COSINE", distanceResultField: "distance",
}).get();
```

小型 embedding 模型對「北歐＋極光」這種組合查詢分辨力不足，所以**多取候選再重排**：

1. **範圍過濾**：問題提到洲／區域／國家 → 只留該範圍的資料（不夠時用 `where("country","in",[...])` 補）。
2. **關鍵字加權**：標籤、名稱、主題同義詞（海島→海灘、浮潛…）、預算詞（便宜、平價…）命中就加分。
3. 分數 = `1 - distance + boost`，取前 K 筆。

效果：「北歐看極光」從「卑爾根、奧斯陸、赫爾辛基、科茲窩」→「特羅姆瑟、羅瓦涅米、卑爾根、薩利色爾卡」。

---

## 6. 讓 AI 不亂編：防幻覺設計

| 問題 | 做法 |
|---|---|
| AI 編座標 | JSON Schema 不給座標欄位；座標只來自資料庫，或用 OpenStreetMap Nominatim 查，查不到標示「無法定位」 |
| AI 把城市座標套到館內景點 | 只有「活動名稱 = 資料庫景點名稱」才套用資料庫座標與照片 |
| AI 填不存在的 id | 驗證時把不在資料庫的 id 改成 null |
| 費用、交通時間 | 一律標示「AI 估算」 |
| 沒有評分、營業時間資料 | 不顯示，或顯示「尚無資料」，不要捏造 |
| 照片 | 只用 Wikimedia Commons 授權照片，存作者、授權、來源並顯示 |
| 沒有路線資料 | 地圖用虛線連接並標示「示意連線」，不把直線距離當交通時間 |
| 推薦理由 | 只用資料庫欄位產生（例如「資料庫標示 7 月適合前往」） |

---

## 7. Firebase 設定：資料庫、權限、Google 登入

### 7.1 建立專案（Console 操作）

1. <https://console.firebase.google.com/> → 新增專案。
2. **Firestore Database** → 建立資料庫（選地區，例如 asia-east1）→ 正式版模式。
3. 專案設定 → **服務帳戶** → 產生新的私密金鑰 → 存成 `serviceAccountKey.json`（**不進 git**）。
4. `.env`：

```env
GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json
FIREBASE_PROJECT_ID=你的專案ID
```

### 7.2 後端初始化

```ts
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
if (!getApps().length) initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID, credential: applicationDefault() });
export const db = getFirestore();
```

- 想離線開發：`firebase emulators:start --only firestore`，`.env` 加 `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`。

### 7.3 安全規則：全部拒絕

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} { allow read, write: if false; }
  }
}
```

Admin SDK 不受規則限制，所以後端照常讀寫；前端無法直接碰資料庫。

### 7.4 Google 登入（Firebase Authentication）

**Console 操作（必須手動）**
1. Authentication → **開始使用**（沒按過的話 API 會回 `CONFIGURATION_NOT_FOUND`）。
2. 登入方式 → Google → 啟用 → 選支援信箱 → 儲存。
3. 專案設定 → 一般 → 新增「網頁應用程式」→ 取得 SDK 設定，填 `.env`：

```env
FIREBASE_WEB_API_KEY=...
FIREBASE_AUTH_DOMAIN=你的專案ID.firebaseapp.com
FIREBASE_APP_ID=...
```

> 網頁設定的 apiKey **不是密鑰**（本來就會出現在瀏覽器）；真正的保護是「後端驗證 token＋規則全拒絕」。
> 部署到其他網域要加到 Authentication → 設定 → 授權網域（localhost 預設允許）。

**前端**（不用建置工具，直接從 gstatic 載入官方 ES Module）

```js
const SDK = "https://www.gstatic.com/firebasejs/13.5.1";   // 版本用 npm view firebase version 查
const [{ initializeApp }, fb] = await Promise.all([import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`)]);
const auth = fb.getAuth(initializeApp(await (await fetch("/api/config")).json().then((j) => j.firebase)));
await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());   // popup 被擋時改 signInWithRedirect
const token = await auth.currentUser.getIdToken();              // 呼叫後端時放 Authorization: Bearer
```

**後端驗證**

```ts
import { getAuth } from "firebase-admin/auth";
const t = await getAuth().verifyIdToken(req.headers.authorization!.slice(7));
res.locals.user = { uid: t.uid, email: t.email };   // uid 只能來自 token，不能讓前端指定
```

### 7.5 資料庫設計（集合 = 資料表）

| 集合 | 一筆代表 | 文件 id |
|---|---|---|
| `destinations` | 一個景點（含 `embedding`、`text`、`lookup`） | 自訂代碼，如 `jp-kyoto` |
| `users` | 一位會員：profile、收藏、清單、偏好 | Firebase uid |
| `users/{uid}/trips` | 會員的一個行程 | 行程 id |
| `chats/{sessionId}/messages` | AI 對話紀錄 | 自動 |
| `geocache` | 定位結果快取 | 查詢字串 SHA-1 |

設計原則：
- 「屬於某個使用者、會一直變多的東西」放子集合（trips），單一文件上限 1MB。
- **Firestore 不接受 `undefined`**：寫入前 `JSON.parse(JSON.stringify(obj))` 或過濾掉空值。
- 不能直接巢狀陣列（陣列裡放陣列）；陣列裡放物件、物件裡再放陣列可以。
- 第一次登入時把瀏覽器的訪客資料合併上雲（收藏取聯集、行程取 updatedAt 較新）。

---

## 8. 資料管線：匯入、補資料、匯出、Migration

```
data/destinations.json ──npm run seed──▶ Firestore（唯一資料來源）──npm run export──▶ data/destinations.json（備份）
                                               ▲
                                   npm run enrich（補座標、照片）
```

| 指令 | 做什麼 |
|---|---|
| `seed` | JSON → Firestore（重新產生 embedding，merge 寫入） |
| `export` | Firestore → JSON（不含向量），可進 git 當版本紀錄 |
| `enrich` | 為缺座標／照片的資料查 Nominatim、Wikipedia/Commons，直接寫回 Firestore |
| `migrate` | 加新欄位：**先備份 → 只用 merge → 可回復**，支援 `--dry-run` |
| `migrate:rollback -- 檔案` | 從備份完整還原 |

**Migration 安全規則（照抄）**
1. 執行前把整個集合（含向量、時間戳）備份到 `backups/`（向量存成 `{__vector: [...]}`、時間存成 `{__timestamp: ISO}`）。
2. 只用 `set(..., { merge: true })`，不刪文件、不刪使用者自己加的欄位。
3. 先 `--dry-run` 看會改哪些。
4. 印出還原指令。

**外部免費 API 規則**
- Nominatim：每秒最多 1 次、要有 User-Agent（用一般名稱，不放個人資料）、結果要快取。
- Wikipedia API：一次最多 50 個標題，要分批；遇到 429 依 `retry-after` 重試。中文維基沒圖就查英文維基。
- 地圖圖磚：OpenStreetMap 要顯示署名；大流量要改用付費服務。

---

## 9. Log、限流、錯誤處理

**Log（pino）**
- 終端機彩色、`logs/app.log`（全部 JSON）、`logs/error.log`（只有錯誤）。
- 每個請求有 `x-request-id`、狀態碼、耗時；遮蔽 `authorization`、`cookie`。
- 記錄：RAG 查詢與命中、Gemini 耗時與 token 用量、錯誤 stack。
- 查詢：`grep '"module":"rag"' logs/app.log`、`grep '"level":50' logs/app.log`

**限流**：AI 路由每 IP 每分鐘 20 次、定位 120 次、會員 API 240 次。

**錯誤**：後端統一轉成中文訊息；前端每個區塊都有 Loading／Empty／Error（含重試按鈕）三種狀態。

---

## 10. 前端架構（不用建置工具）

- `index.html` 用 `<script type="module" src="/js/main.js">`；頁面用動態 `import()` 載入。
- 第三方套件從 node_modules 掛成靜態檔：`app.use("/vendor/leaflet", express.static("node_modules/leaflet/dist"))`。
- 前後端共用常數放 `shared/`，後端 `import "../shared/x.js"`，前端 `import "../../../shared/x.js"`（瀏覽器會自動截到 `/shared`）。
- `h()` 小工具建立 DOM，一律用 `textContent`（防 XSS）。
- 設計變數集中在 `css/tokens.css`（顏色、字級、間距、圓角、陰影、深色模式）。
- 狀態：`store.js`（localStorage 快取＋訂閱），登入後由 `cloudSync.js` 同步到後端。
- 路由用 hash（`#/explore?country=日本`），重新整理不會 404，篩選條件存在網址。

---

## 11. 測試

| 類型 | 工具 | 指令 |
|---|---|---|
| 型別 | tsc | `npm run typecheck` |
| 程式風格 | ESLint（flat config，瀏覽器全域加 `L`、`Sortable`、`lucide`） | `npm run lint` |
| 單元測試 | `node:test` + tsx | `npm test` |
| 冒煙測試 | playwright-core + 本機 Edge：每頁 × 桌機／平板／手機，抓 console 錯誤、HTTP 錯誤、水平捲軸 | `npm run test:smoke` |
| 端對端 | 收藏、篩選、真實 AI 產生行程、地圖、Undo、分享、深色模式 | `npm run test:e2e` |
| 登入同步 | Admin SDK 產生 custom token → 瀏覽器 `signInWithCustomToken` → 驗證 → 刪測試帳號 | `npm run test:sync` |

```js
const browser = await chromium.launch({ channel: "msedge", headless: true });  // 不用下載瀏覽器
```

測試小技巧：
- hash 換頁不會觸發完整載入，要 `waitForSelector` 或 `waitForURL` 等新內容出來再檢查。
- 純邏輯（篩選、推薦、合併、驗證）抽到不依賴 `window` 的模組才能用 node 測。

---

## 12. 踩雷紀錄

| 症狀 | 原因 | 解法 |
|---|---|---|
| PowerShell：`npm : 因為這個系統上已停用指令碼執行` | 執行原則擋下 `npm.ps1` | 用 `npm.cmd run dev`，或 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| 沒有 Python | Windows 沒裝 | 整個專案用 Node.js |
| Git Bash 用 curl 送中文變亂碼 | 終端機編碼 | 測 API 改用 `node -e "fetch(...)"` |
| Gemini 404 | 模型對新帳號不開放／名稱不存在 | `npm run models` 查可用模型 |
| 聊天「卡住」 | 一般 Flash 第一個字要 10–38 秒，且沒設逾時 | 換 flash-lite、`thinkingLevel: LOW`、90 秒逾時、斷線中止 |
| Gemini 503 high demand | 官方暫時忙碌 | 重試一次＋中文提示 |
| `ERR_CONNECTION_REFUSED` | 伺服器沒啟動 | `npm.cmd run dev` |
| 建索引時問「要在本機裝什麼」 | gcloud 指令 | 用 Cloud Shell 執行即可 |
| 建索引回 `ALREADY_EXISTS` | 已建好 | 不用處理 |
| Firestore：`Cannot use "undefined" as a Firestore value` | 欄位值是 undefined | 寫入前過濾空值 |
| `VectorValue` 無法 import | firebase-admin 沒匯出 | 用 duck typing：`typeof v.toArray === "function"` |
| Auth：`CONFIGURATION_NOT_FOUND` | Authentication 從沒按「開始使用」 | Console → Authentication → 開始使用 |
| `createCustomToken` 要求啟用 IAM Credentials API | `applicationDefault()` 用 IAM 簽章 | 測試時用 `cert(服務帳戶 JSON)` 另建 app 在本機簽 |
| Wikipedia 429 | 請求太多 | 分批（≤50）、間隔 1 秒、依 retry-after 重試 |
| Nominatim 座標落在行政區中心 | 查詢字串太廣（例如「重慶市」） | 用更精確的查詢（「渝中区, 重庆市」），並人工檢查結果 |
| GitHub `GH007: push would publish a private email address` | commit 用了私人信箱 | `git config user.email 你的ID+帳號@users.noreply.github.com` 後重新 commit；或到 GitHub → Settings → Emails 關掉保護 |
| 卡片上的按鈕點不到 | 整張卡片可點的 `a::after` 蓋住按鈕 | 按鈕 `position: relative; z-index: 1` |
| 快速換頁後地圖沒釋放 | 舊頁面晚完成、覆蓋新頁面的 cleanup | 路由加 navigation token，過期的頁面立刻清理 |
| 推薦淡季景點 | 只加分不扣分 | 不在適合月份扣分 |

---

## 13. 新專案檢查清單

**準備**
- [ ] 建 git repo、`.gitignore`（先加 `.env`、金鑰、logs、backups）
- [ ] `git config user.email` 設成 GitHub noreply 信箱（避免 GH007）
- [ ] Node 20+；Windows 記得用 `npm.cmd`

**LLM**
- [ ] AI Studio 申請 Gemini 金鑰 → `.env`
- [ ] `npm run models` 確認模型；預設 flash-lite + `thinkingLevel: LOW`
- [ ] 設逾時、斷線中止、503 重試、中文錯誤訊息
- [ ] system prompt：角色、語言、`<documents>` 規則、禁止捏造

**Firebase**
- [ ] 建專案、Firestore、服務帳戶金鑰 → `.env`
- [ ] 安全規則全部拒絕
- [ ] 建向量索引（維度＝embedding 維度）
- [ ] 需要登入：Authentication 開始使用 → Google → 網頁應用程式設定 → `.env`

**資料**
- [ ] 定義 zod schema（資料、請求、AI 輸出共用）
- [ ] seed / export / migrate（先備份、merge、dry-run、rollback）
- [ ] 事實資料（座標、照片、價格）只來自可信來源並標示出處

**品質**
- [ ] pino log（request id、耗時、token 用量）
- [ ] 限流、輸入驗證
- [ ] Loading／Empty／Error 狀態、圖片失敗備援
- [ ] 單元測試、ESLint、瀏覽器冒煙測試（桌機／平板／手機）
- [ ] README：功能、架構、啟動方式、環境變數、API、資料結構
