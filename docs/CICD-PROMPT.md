# CI/CD 公版 Prompt（GitHub Actions ＋ Render ＋ 緊急維護）

> **用法（給人看）**：把這個檔案複製到新專案的 `docs/CICD-PROMPT.md`，然後對 AI 說：
>
> ```
> 請閱讀 docs/CICD-PROMPT.md，照裡面的步驟幫這個專案加上 CI/CD 與緊急維護機制，
> 並一步一步帶我完成 Render、Firebase、GitHub 的一次性設定。
> ```
>
> 下面的內容是寫給 AI 的指示。它已經整理過一次實際導入的經驗：只保留最後確認可行的做法，走錯的路改寫成「必須遵守」的規則。

---

## 給 AI 的指示

你要替這個專案建立三樣東西：
1. **CI**：每次推送與 Pull Request 自動檢查。
2. **CD**：main 分支 CI 通過後，自動部署到 Render。
3. **緊急維護機制**：退回舊版、hotfix、維護模式、確認線上版本。

最後寫一份給專案擁有者看的維護手冊，並帶他完成平台上的一次性設定。

### 0. 先了解專案，再動手

先讀程式碼確認以下事項，不要用猜的：

- **語言與執行**：啟動指令（例如 `npm start`）、Node 版本、建置步驟。
- **檢查指令**：lint、型別檢查、單元測試各是哪個指令。只把**不需要密鑰、不會寫入正式資料庫**的測試放進 CI；需要真實雲端服務的端對端測試留在本機跑。
- **密鑰與設定檔**：程式需要哪些環境變數，以及哪些檔案型密鑰（例如 Firebase 服務帳戶 JSON）。確認這些都在 `.gitignore` 裡，絕不 commit。
- **無密鑰能否啟動**：沒有任何密鑰時，伺服器能不能啟動。CI 的「啟動測試」需要這件事成立。不行的話，把雲端連線改成用到時才連，不要在啟動時就呼叫。
- **用 IP 判斷身分的地方**：例如限流、訪客次數。部署在代理後面時要設定 trust proxy，否則所有人共用一個 IP。
- **記憶體大戶**：例如本機 ML 模型。量一下記憶體（`process.memoryUsage().rss`）；Render 免費方案只有 512 MB。
- **是否有管理後台**：有的話，加一個「系統狀態」頁。

部署平台預設用 **Render**。如果專案不是 Node，照同樣的原則調整 `render.yaml` 的 runtime 與指令即可。

### 1. 程式端要加的東西

1. **健康檢查** `GET /api/health`
   - 回 `{ ok: true, commit, maintenance, uptimeSec }`。
   - `commit` 讀 `process.env.RENDER_GIT_COMMIT`（Render 自動提供完整 SHA），本機為 `null`。
   - 不能連資料庫或外部服務：它要在維護模式、沒有密鑰時也回 200。
2. **維護模式**：環境變數 `MAINTENANCE_MODE=1` 時，掛一個最前面的 middleware。
   - 除了 `/api/health`，API 一律回 `503 { error, code: "maintenance" }`。
   - 網頁回一個簡單的 503「維護中」HTML，加上 `Retry-After` 標頭。
   - 說明文字讀 `MAINTENANCE_MESSAGE`，放進 HTML 前要跳脫 `& < > " '`。
3. **trust proxy**：讀 `TRUST_PROXY`。
   - 純數字轉 number，`true`／`false` 轉 boolean，其他字串原樣傳給 `app.set("trust proxy", …)`。
   - 沒設定時不呼叫（本機）。
   - Render 先用 `1`，部署後用「系統狀態」驗證。
4. **系統狀態 API**（管理員限定，例如 `GET /api/admin/system`）
   - 回 commit、Node 版本、uptime、記憶體（rss、heapUsed，單位 MB）、維護模式、trustProxy、`req.ip`、`x-forwarded-for`、是否在 Render（`process.env.RENDER`）。
   - 後台做一個「系統狀態」分頁顯示這些資訊：
     - commit 連到 GitHub 的那次修改。
     - 判斷出的 IP 是內部位址（10.、127.、172.16–31.、192.168.、::1、fc/fd）時，顯示「代理設定可能不正確」的警告。
5. **log**：顏色只在終端機開啟（`colorize: Boolean(process.stdout.isTTY)`），Render 的 Logs 才不會出現亂碼。
6. **不要在伺服器上跑本機 ML 模型**：免費方案只有 512 MB。實測本機 embedding 模型（transformers＋onnxruntime）第一次使用就多佔約 500 MB，伺服器會被強制重啟（502）。
   - Embedding 改用雲端 API，例如 Gemini `gemini-embedding-001`：用 `outputDimensionality` 輸出與索引相同的維度，自己做正規化。
   - 呼叫要有逾時與有限次數重試。失敗時改用記憶體內的關鍵字檢索（BM25），**絕不**改載入本機模型。
   - 換 embedding 模型要寫可回復的 migration：先備份，舊向量保留在 `embeddingLegacy` 欄位，可重複執行。
7. **AI 負載保護**：
   - 同時處理數上限（預設 3），其餘排隊；排隊滿、等太久或記憶體過高時回 503「目前使用人數較多」。要在送出 SSE 標頭之前判斷，才能回 JSON。
   - 記憶體監控：每 2 秒取樣，記錄峰值；超過 400 MB 寫警告 log；系統狀態頁顯示峰值。
   - Gemini 的 429／5xx 用指數退避重試，只在串流開始前重試。
   - 啟動指令用單一程序：`node --max-old-space-size=256 --import tsx backend/server.ts`。`tsx` CLI 會多開一個父程序；`tsx` 要放在 dependencies。
8. **`.env.example`、README 的環境變數表**：補上 `TRUST_PROXY`、`MAINTENANCE_MODE`、`MAINTENANCE_MESSAGE`。

### 2. 要新增的檔案

| 檔案 | 內容 |
|---|---|
| `.node-version` | 主版本號，例如 `24`（CI 與 Render 共用） |
| `render.yaml` | 見下方範本 |
| `.github/workflows/ci.yml` | 見下方範本，依專案調整檢查指令與啟動測試的環境變數 |
| `.github/workflows/emergency.yml` | 見下方範本，通常可以原封不動使用 |
| `docs/CICD.md` | 給擁有者看的手冊，見第 4 節 |

**不要**新增任何「在 main 上執行、並等待 Render 部署完成」的 workflow，原因見第 6 節。

### 3. 交付前自己驗證

1. 用 `git archive HEAD` 把專案解壓到暫存資料夾，裡面不會有 `.env` 與密鑰檔。
   - 在那裡跑 lint、型別檢查、單元測試，確認不需要密鑰就能通過。
   - 只取消設定 `GOOGLE_APPLICATION_CREDENTIALS` 這類變數還不夠，`dotenv` 會從 `.env` 讀回來。
2. 同一個暫存資料夾裡，用假的設定啟動伺服器：
   - `/api/health` 回 200、首頁回 200。
   - 再用 `MAINTENANCE_MODE=1` 啟動一次：API 和網頁回 503、健康檢查仍回 200、說明文字有跳脫。
3. 測試用的伺服器只停你自己啟動的那個（依 PID 或連接埠），暫存資料夾用完刪掉。
4. 推上 GitHub 後，用公開 API 確認 CI 結果：
   - `GET https://api.github.com/repos/{owner}/{repo}/actions/runs`
   - workflow 有沒有被註冊：`/actions/workflows`。

### 4. 維護手冊 `docs/CICD.md` 的內容

用專案擁有者的語言寫，對象是「會用 Git、但不熟維運」的人。依序包含：

1. **整體流程圖**：push → CI → Render（checksPass）→ 健康檢查切換流量 → 用「系統狀態」或 `/api/health` 確認版本。
2. **一次性設定**：第 5 節的步驟。
3. **平常怎麼改程式**：feature 分支 → PR → 合併 → 自動部署。
4. **🚨 緊急狀況處理**：先放一張「狀況 → 最快處理 → 需要的時間」對照表，再逐項說明。
   - A. **退回上一版**
     - Render → Deploys → Rollback；或 GitHub「緊急操作」選 rollback。
     - 用粗體提醒：退回後 Render 會**關閉自動部署**，修好後要到 Settings → Auto-Deploy 改回 **After CI Checks Pass**。
     - 免費方案的舊建置只保留 7 天。
   - B. **hotfix**
     - `hotfix/*` 分支的指令、`git revert` 的用法、手邊沒電腦時在 GitHub 網頁改。
     - CI 故障時用「緊急操作」的 deploy-latest，只有在必要時才勾 skip_checks。
   - C. **維護模式**：Render → Environment 設 `MAINTENANCE_MODE=1`，約 1 分鐘生效。
   - D. **關閉或限制付費功能**：專案如果有後台開關（例如 AI 次數），寫出怎麼用；最後手段是停用供應商金鑰。
   - E. **金鑰外洩**：一張表，列出每種金鑰怎麼作廢與更換。提醒：被 commit 過的金鑰一定要作廢。
   - F. **網站打不開**：依序檢查休眠、Events、Logs 常見錯誤（憑證、`Out of memory`）、`/api/health`、最後退回上一版。
5. **記憶體與方案**：實際量到的數字，以及不夠時的選項。
6. **相關環境變數表**、**本機重現 CI 的指令**。
7. **為什麼沒有自動確認上線的流程**：一句話說明第 6 節的互相等待問題。

README 加一段「部署、CI/CD 與緊急維護」，連到這份手冊。

### 5. 帶擁有者完成一次性設定（照這個順序）

擁有者會一步一步截圖給你，每次只講下一步要點哪裡。**任何密鑰都只貼到平台上，絕不貼進對話**；這點要提醒擁有者。網址不是密鑰，可以請他貼。

1. **註冊 Render**：render.com → **Get started** → 用 **GitHub** 登入（之後才能直接讀 repo，不用綁信用卡）。
   - 接著出現的問卷（例如 "What are you interested in?"）不影響任何設定，選 **Web apps & APIs** 繼續。
2. **建立服務**：Dashboard → **New ＋ → Blueprint** → 授權 GitHub（可以選 Only select repositories）→ 選 repo。Render 會讀取 `render.yaml`。
3. **填環境變數**：畫面左邊列出 `sync: false` 的變數名稱，**值的輸入框在右邊**，畫面窄時會被切掉。
   - 請擁有者把 `.env` 裡等號後面的值貼進去，不含 `KEY=`、引號與空白。
   - 出現 "There are some errors above" 通常是有值沒填，或最上方的 Blueprint Name 沒填。
   - 按 **Deploy Blueprint**。
4. **不用另外部署程式**：Render 會直接從 GitHub 的 main 抓程式，擁有者常會問這件事。
5. **上傳檔案型密鑰**：點進服務（不是 Blueprint 頁）→ **Environment → Secret Files → Add Secret File**。
   - 檔名要和 `render.yaml` 指定的完全一樣，例如 `serviceAccountKey.json`；內容貼上檔案全文。
   - 執行時路徑是 `/etc/secrets/<檔名>`。
   - 存檔後 Render 會重新部署。部署清單出現綠色勾勾、頁面上方顯示 `https://<服務名稱>-xxxx.onrender.com`，就是上線了。
6. **實際網址**：請擁有者從服務頁面複製網址。Render 常在名稱後加亂碼後綴，**不要自己用服務名稱猜網址**；同名網址可能屬於別人。
7. **登入網域**：如果有 Firebase Auth，到 Firebase Console → Authentication → 設定 → **授權網域**，新增 `xxxx.onrender.com`（不加 `https://`）。
8. **GitHub 設定**：repo → **Settings → Secrets and variables → Actions**。
   - **Secrets** 分頁：新增 `RENDER_DEPLOY_HOOK_URL`。值在 **Render 服務頁 → Settings → Deploy Hook**。
     - 擁有者可能會跑到 Workspace 的「Build Pipeline」付費頁面。那頁什麼都不用改：Starter 每月有 500 分鐘免費建置時間，花費上限保持 $0，用完只會暫停建置、不會扣款。
   - **Variables** 分頁：新增 `SITE_URL` = 實際網址，結尾不加 `/`。Variables 的值看得到，可以請擁有者核對。
9. **（建議）保護 main**：Settings → Branches → 規則 `main` → Require status checks，選 CI 的檢查。
10. **測試緊急操作**：Actions → **緊急操作** → Run workflow，填入 action `deploy-latest`、reason「測試緊急部署」，不勾 skip_checks。
    - 線上本來就是同一版時，「等待上線」會立即結束並留下提示，這是正常的；到 Render 的 Events 確認重新部署完成即可。
11. **驗證 CD**：推一個小 commit，輪詢 `SITE_URL/api/health`，直到 `commit` 變成新的 SHA（通常 2–5 分鐘）。
12. **代理設定**：請擁有者用管理員登入線上網站 → 後台「系統狀態」，比對判斷出的 IP 與 Google「我的 IP」。
    - 不一樣就把 `TRUST_PROXY` 調成 `2`、`3`，用剛好正確的最小值；數字越大越容易被偽造 IP。

### 6. 必須遵守（踩過的陷阱）

- **不能有「等待部署」的檢查**：Render 的 `autoDeployTrigger: checksPass` 會等 commit 上**所有** GitHub 檢查都通過才部署。任何在 main 上執行的 Actions 都會成為那個 commit 的檢查，包括 `workflow_run`、`workflow_dispatch`。所以不能有「等 Render 部署完成」的自動 workflow，否則雙方互相等待，Render 永遠不部署。上線確認只能放在：
  - 用 Deploy Hook 直接部署的「緊急操作」裡（不受檢查影響）；
  - 系統狀態頁；
  - 手動輪詢 `/api/health`。
- **指定版本部署會關閉自動部署**：Deploy Hook 加 `&ref=<sha>`，或在 Dashboard 按 Rollback，Render 都會關閉自動部署。手冊與 workflow 的摘要都要提醒，事後改回 **After CI Checks Pass**。不加 `ref` 的 Deploy Hook 不會關閉自動部署。
- **CI 不放密鑰**：CI 只跑不需要密鑰的檢查，啟動測試用假的設定值。
- **密鑰只放平台**：`render.yaml` 只放非密鑰的值。密鑰用 `sync: false`（建立服務時填）或 Secret Files；隨機鹽值用 `generateValue: true`。
- **維護模式不寫進 `render.yaml`**：避免 Blueprint 同步時把擁有者在 Dashboard 的開關蓋掉。需要時直接在 Environment 新增。
- **健康檢查不碰外部服務**：維護模式與無密鑰時都要回 200，否則部署會被判定失敗。
- **用穩定性測試驗收記憶體**：連續 20 題、5 題同時、行程規劃，記錄每階段記憶體與峰值，目標 < 400 MB。連續提問要間隔約 4.5 秒，否則會先撞到 Gemini 免費額度（每分鐘約 15 次）的 429，而不是記憶體問題。
- **免費方案限制**：512 MB 記憶體，閒置 15 分鐘休眠（下次開啟約 50 秒），舊建置保留 7 天。記憶體可能不夠時，先告訴擁有者實測數字與選項（升級方案，或把重量級運算改用雲端 API），不要自己決定付費。
- **Actions 版本**：用 `actions/checkout@v5`、`actions/setup-node@v5`。v4 會出現 Node.js 20 已淘汰的警告。
- **確認部署要比對完整 SHA**：`RENDER_GIT_COMMIT` 是完整 SHA，CI 的 `head_sha` 也是完整的。
- **commit 與推送**：依擁有者的習慣；commit 訊息照專案慣例，不要 commit `.env`、金鑰檔。

---

## 範本

### `render.yaml`

把 `{…}` 換成專案的值；`envVars` 依第 0 節查到的變數增減。

```yaml
# Render 部署設定（Blueprint）。說明見 docs/CICD.md
# 密鑰不寫在這裡：sync: false 的變數在建立服務時填寫；檔案型密鑰用 Secret Files 上傳。
services:
  - type: web
    name: {服務名稱}
    runtime: node
    plan: free # 512 MB；記憶體不夠見 docs/CICD.md「記憶體與方案」
    region: singapore # 離台灣最近；建立後不能更改
    branch: main
    autoDeployTrigger: checksPass # GitHub 上的檢查全部通過才部署
    buildCommand: npm ci
    startCommand: npm start
    healthCheckPath: /api/health # 新版本回 200 才切換流量，失敗時舊版本繼續服務
    envVars:
      - key: NODE_VERSION
        value: "24"
      - key: TRUST_PROXY
        value: "1" # 部署後到後台「系統狀態」確認
      - key: LOG_LEVEL
        value: info
      # 非密鑰的固定值，例如：
      # - key: FIREBASE_PROJECT_ID
      #   value: {專案 ID}
      # - key: GOOGLE_APPLICATION_CREDENTIALS
      #   value: /etc/secrets/serviceAccountKey.json
      # 隨機鹽值：
      # - key: USAGE_SALT
      #   generateValue: true
      # 密鑰（建立服務時在 Render 填）：
      # - key: {API_KEY 名稱}
      #   sync: false
```

### 健康檢查與維護模式（Express 範例）

```ts
// config
trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
maintenance: /^(1|true|on|yes)$/i.test(process.env.MAINTENANCE_MODE ?? ""),
maintenanceMessage: process.env.MAINTENANCE_MESSAGE ?? "",
commit: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT ?? null,

function parseTrustProxy(v?: string): boolean | number | string {
  if (!v) return false;
  if (/^\d+$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true";
  return v;
}

// server（放在所有路由與靜態檔之前）
const app = express();
if (config.trustProxy) app.set("trust proxy", config.trustProxy);
const startedAt = Date.now();

if (config.maintenance) {
  const message = config.maintenanceMessage || "網站維護中，請稍後再回來。";
  app.use((req, res, next) => {
    if (req.path === "/api/health") return next();
    res.setHeader("Retry-After", "600");
    if (req.path.startsWith("/api/")) return res.status(503).json({ error: message, code: "maintenance" });
    const safe = message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    res.status(503).type("html").send(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>維護中</title></head><body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0"><main style="text-align:center"><h1>🛠️ 維護中</h1><p>${safe}</p></main></body></html>`);
  });
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, commit: config.commit, maintenance: config.maintenance, uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
});
```

### `.github/workflows/ci.yml`

依專案調整：檢查步驟的指令；「啟動測試」的 `env` 只放啟動所需的假值（例如假的專案 ID），不放密鑰。

```yaml
# CI：每次推送與 Pull Request 都會跑。main 分支通過後，Render 才會自動部署（render.yaml 的 autoDeployTrigger: checksPass）。
name: CI

on:
  push:
    branches: [main, "hotfix/**"]
  pull_request:
    branches: [main]
  workflow_dispatch:

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  checks:
    name: 檢查（lint・型別・單元測試・啟動）
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version-file: .node-version
          cache: npm
      - run: npm ci
      - name: Lint
        run: npm run lint
      - name: 型別檢查
        run: npm run typecheck
      - name: 單元測試
        run: npm test
      # 不需要任何密鑰：只確認伺服器能啟動、健康檢查回 200（抓出啟動就當掉的錯誤）
      - name: 啟動測試
        env:
          PORT: "3999"
          FIREBASE_PROJECT_ID: ci-smoke
          LOG_DIR: /tmp/travel-logs
        run: |
          npm start > /tmp/server.log 2>&1 &
          for i in $(seq 1 40); do
            if curl -fsS http://localhost:3999/api/health; then echo; echo "伺服器啟動成功"; exit 0; fi
            sleep 1
          done
          echo "::error::伺服器 40 秒內沒有啟動"
          cat /tmp/server.log
          exit 1
```

### `.github/workflows/emergency.yml`

通用範本，通常不用修改。需要 Secrets `RENDER_DEPLOY_HOOK_URL`、Variables `SITE_URL`，以及第 1 節的 `/api/health` 回報 `commit`。

```yaml
# 緊急操作（GitHub → Actions → 緊急操作 → Run workflow）。用法見 docs/CICD.md
#  - deploy-latest：立刻部署 main 最新版本（CI 卡住或 Render 沒有自動部署時用）
#  - rollback：把網站退回指定的 commit（新版本出問題、來不及修時用）
# 需要 GitHub Secrets：RENDER_DEPLOY_HOOK_URL；Variables：SITE_URL（選填，用來確認上線）
name: 緊急操作

on:
  workflow_dispatch:
    inputs:
      action:
        description: 要做什麼
        type: choice
        options: [deploy-latest, rollback]
        required: true
      commit:
        description: rollback 時要退回的 commit（完整或前 7 碼）
        required: false
      reason:
        description: 原因（會記錄在執行紀錄裡）
        required: true
      skip_checks:
        description: deploy-latest 時跳過檢查（只在 CI 本身故障時使用）
        type: boolean
        default: false

concurrency:
  group: emergency
  cancel-in-progress: false

permissions:
  contents: read

jobs:
  run:
    name: ${{ inputs.action }}
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      HOOK: ${{ secrets.RENDER_DEPLOY_HOOK_URL }}
      SITE_URL: ${{ vars.SITE_URL }}
    steps:
      - uses: actions/checkout@v5
        with:
          ref: main
          fetch-depth: 0

      - name: 確認設定
        run: |
          if [ -z "$HOOK" ]; then echo "::error::請先在 GitHub Secrets 設定 RENDER_DEPLOY_HOOK_URL（見 docs/CICD.md）"; exit 1; fi
          {
            echo "## 緊急操作：${{ inputs.action }}"
            echo "- 執行者：${{ github.actor }}"
            echo "- 原因：${{ inputs.reason }}"
          } >> "$GITHUB_STEP_SUMMARY"

      - name: 決定要部署的版本
        id: target
        env:
          ACTION: ${{ inputs.action }}
          INPUT_COMMIT: ${{ inputs.commit }}
        run: |
          if [ "$ACTION" = "rollback" ]; then
            if ! echo "$INPUT_COMMIT" | grep -Eq '^[0-9a-f]{7,40}$'; then echo "::error::rollback 需要填 commit（7–40 碼英數）"; exit 1; fi
            sha=$(git rev-parse --verify "$INPUT_COMMIT^{commit}" 2>/dev/null) || { echo "::error::找不到 commit $INPUT_COMMIT"; exit 1; }
            git merge-base --is-ancestor "$sha" origin/main || { echo "::error::$INPUT_COMMIT 不在 main 的歷史裡，不能退回"; exit 1; }
          else
            sha=$(git rev-parse origin/main)
          fi
          echo "sha=$sha" >> "$GITHUB_OUTPUT"
          echo "- 目標版本：\`${sha:0:7}\` $(git log -1 --format=%s "$sha")" >> "$GITHUB_STEP_SUMMARY"

      - uses: actions/setup-node@v5
        if: inputs.action == 'deploy-latest' && !inputs.skip_checks
        with:
          node-version-file: .node-version
          cache: npm
      - name: 快速檢查（型別＋單元測試）
        if: inputs.action == 'deploy-latest' && !inputs.skip_checks
        run: npm ci && npm run typecheck && npm test

      - name: 觸發 Render 部署
        env:
          ACTION: ${{ inputs.action }}
          SHA: ${{ steps.target.outputs.sha }}
        run: |
          if [ "$ACTION" = "rollback" ]; then
            # 指定 ref 部署特定版本；Render 會因此關閉自動部署，修好後要記得重新開啟（見 docs/CICD.md）
            url="$HOOK&ref=$SHA"
            echo "- ⚠️ 指定版本部署會關閉 Render 自動部署，修好後到 Render → Settings → Auto-Deploy 重新開啟" >> "$GITHUB_STEP_SUMMARY"
          else
            url="$HOOK"
          fi
          code=$(curl -sS -o /tmp/resp.json -w '%{http_code}' -X POST "$url")
          echo "Render 回應：HTTP $code"
          case "$code" in
            200|201|202) echo "已觸發部署" ;;
            404) echo "::error::Render 找不到這個 Deploy Hook 或 commit（Hook 可能已重新產生）"; exit 1 ;;
            409) echo "::error::Render 服務已暫停（suspended）"; exit 1 ;;
            *) echo "::error::觸發部署失敗（HTTP $code）"; exit 1 ;;
          esac

      - name: 等待新版本上線
        env:
          SHA: ${{ steps.target.outputs.sha }}
        run: |
          if [ -z "$SITE_URL" ]; then echo "::notice::沒有設定 SITE_URL，請到 Render 的 Events 確認部署結果"; exit 0; fi
          before=$(curl -fsS --max-time 60 "$SITE_URL/api/health" | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p' || true)
          if [ "$before" = "$SHA" ]; then
            echo "::notice::線上本來就是 ${SHA:0:7}。Render 仍會在背景重新部署同一版，請到 Render 的 Events 確認完成（約 3–5 分鐘）"
            echo "- ℹ️ 線上本來就是這一版，重新部署同一版請到 Render 的 Events 確認" >> "$GITHUB_STEP_SUMMARY"
            exit 0
          fi
          for i in $(seq 1 80); do
            body=$(curl -fsS --max-time 60 "$SITE_URL/api/health" || true)
            commit=$(echo "$body" | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p')
            if [ "$commit" = "$SHA" ]; then
              echo "✅ 已上線：${SHA:0:7}"
              echo "- ✅ 線上版本已是 \`${SHA:0:7}\`" >> "$GITHUB_STEP_SUMMARY"
              exit 0
            fi
            echo "目前線上：${commit:0:7}（第 $i 次檢查）"
            sleep 15
          done
          echo "::error::20 分鐘內沒有看到新版本上線，請到 Render 的 Events／Logs 查看"
          exit 1
```

### 驗證線上版本（手動）

```bash
# 每 15 秒看一次，直到 commit 變成剛推上去的版本
for i in $(seq 1 40); do curl -s "$SITE_URL/api/health"; echo; sleep 15; done
```
