# 公版開發 Prompt

> 用法：複製下面「完整版」或「精簡版」，把 `{…}` 換成這次的內容，整段貼給 AI（Claude Code 等）。
> 如果新專案資料夾裡放了 `docs/LLM-README.md`（從這個專案複製過去），AI 會照同一套架構和踩雷經驗做，不用再一步一步講。

---

## 完整版

```
請幫我開發一個新專案。開始前先閱讀 docs/LLM-README.md（架構、LLM／RAG／Firebase 設定與踩雷紀錄），沿用其中的做法。

## 專案
- 名稱：{專案名稱}
- 一句話目標：{例如：讓使用者用自然語言查詢食譜並產生一週菜單}
- 使用者：{誰會用、在什麼情境}
- 介面語言：繁體中文（台灣）

## 功能（依優先順序）
1. {功能一：例如 首頁＋搜尋}
2. {功能二：例如 AI 問答（RAG，引用資料庫內容）}
3. {功能三：例如 AI 產生結構化結果（JSON），可拖曳修改、用一句話請 AI 微調}
4. {功能四：例如 Google 登入，收藏與紀錄存雲端}
5. {其他}

## 資料
- 資料內容：{例如 食譜：名稱、食材、步驟、熱量、標籤}
- 初始資料來源：{例如 我提供的 CSV／你整理 30 筆真實資料／公開 API}
- 需要的外部資料：{例如 地圖座標、照片、天氣；只用免費且授權清楚的來源}

## 技術（沒特別說就用這套）
- 後端：Node.js + TypeScript（tsx 執行）+ Express 5 + zod + pino log
- LLM：Google Gemini（@google/genai），模型先用 gemini-3.5-flash-lite、thinkingLevel LOW；問答用串流 SSE，結構化結果用 responseJsonSchema
- RAG：Gemini Embedding API（gemini-embedding-001，outputDimensionality 384，自行正規化）＋ Firestore findNearest；Embedding 失敗時改用關鍵字 BM25；不要在伺服器跑本機 ML 模型（免費主機 512 MB 會爆）
- 資料庫：Firebase Firestore（Admin SDK 只在後端、規則全部拒絕）；登入用 Firebase Auth Google
- 前端：原生 HTML/CSS/ES Modules，不用建置工具；需要時用 Leaflet、Lucide、SortableJS
- 測試：node:test、ESLint、playwright-core（用本機 Edge）
- 我的環境：Windows、PowerShell（npm 請用 npm.cmd）、沒有 Python

## 必須遵守
- 不可捏造價格、評分、評論、座標、營業時間、即時資訊；沒有資料就隱藏或顯示「尚無資料」
- AI 產生的估算值要標示「AI 估算」；事實資料只來自資料庫或可信來源，並顯示出處與授權
- API Key、服務帳戶等密鑰只放 .env 與後端，不可出現在前端或 git
- 不可刪除既有資料；新增欄位要寫可回復的 Migration（先備份、只用 merge、支援 dry-run、有 rollback）
- 程式模組化，不要全部寫在同一個檔案
- 每個需要資料的區塊都有 Loading／Empty／Error（可重試）狀態
- 響應式（桌機、平板、手機）、基本無障礙（鍵盤操作、對比、alt、aria-label）
- 有 log（請求 id、耗時、AI token 用量、錯誤）、AI 路由要限流
- 用 git 管理，每個階段完成就 commit；README 寫清楚功能、架構、設定步驟、環境變數、指令、API、資料庫結構

## 做法
- 需要我在 Console 手動操作的步驟（建 Firebase 專案、開啟登入、建索引、申請金鑰），一步一步告訴我要點哪裡
- 有不確定、會影響方向的決定先問我；其他照上面的預設直接做
- 每完成一個階段就自己跑：typecheck、lint、單元測試、瀏覽器測試（三種尺寸、console 無錯誤），通過才往下

## 完成後回報
1. 完成的功能
2. 新增／修改的檔案
3. 新增的套件
4. 資料庫集合與欄位、Migration
5. 需要設定的環境變數
6. 如何啟動（PowerShell 指令）
7. 測試結果（實際輸出）
8. 尚未完成的項目與原因、需要我手動做的事
```

---

## 精簡版（小專案／快速原型）

```
先讀 docs/LLM-README.md，照裡面的架構與規則做。

做一個「{專案名稱}」：{一句話目標}。
功能：{1. … 2. … 3. …}
資料：{內容與來源}
技術用 README 的預設（Node+TS+Express、Gemini flash-lite、Gemini Embedding + Firestore 向量搜尋、原生前端）。
不捏造事實資料、密鑰只在後端、繁體中文介面、模組化、要有 log／測試／README、每階段 commit。
需要我手動設定的步驟請一步一步帶我做。完成後回報：功能、檔案、套件、資料庫、環境變數、啟動方式、測試結果、未完成項目。
```

---

## 追加功能用

```
目前功能保持不變，請新增：{功能描述}。
- 保留既有資料與功能，不可刪除資料庫或使用者資料
- 新欄位寫可回復的 Migration
- 完成後跑 typecheck、lint、測試、瀏覽器測試，更新 README，commit
- 回報：改了哪些檔案、資料庫變更、測試結果、需要我手動做的事
```

## 除錯用

```
{貼上錯誤訊息或截圖}
發生在：{哪個頁面／哪個指令／做了什麼操作}
請先找出原因（看 logs/error.log、實際重現），說明原因後再修，修完重新測試給我看結果。
```

---

## 填寫小提示

- **功能寫「使用者能做什麼」**，不用寫技術細節（例如「能把行程拖曳換順序」而不是「用 SortableJS」）。
- **資料來源要講清楚**：「你自己整理 30 筆真實資料」和「我給你 CSV」的做法差很多。
- **有參考網站或畫面**就附上截圖，說明「像這樣，但不要照抄」。
- **限制條件放在最前面講**（例如不能用付費服務、一定要離線可用），比做完再改省很多時間。
