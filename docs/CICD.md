# CI/CD 與緊急維護手冊

這份文件說明旅途小幫手怎麼自動測試、自動部署，以及網站出問題時該怎麼處理。

- 網站出事了：直接看 [🚨 緊急狀況處理](#-緊急狀況處理)。
- 第一次設定：從 [一次性設定](#一次性設定) 開始。

---

## 整體流程

```
你推程式到 GitHub
      │
      ▼
GitHub Actions「CI」：lint、型別檢查、單元測試、靜態建置、啟動測試＋Firebase 模擬器整合測試
      │ 全部通過（只有 main 分支會部署）
      ▼
Render 自動建置並部署（render.yaml：autoDeployTrigger: checksPass）
      │ 新版本的 /api/health 回 200 才切換流量，失敗時舊版本繼續服務（零停機）
      ▼
後台「系統狀態」或 /api/health 顯示的版本＝剛剛的 commit，就是上線了
```

| 檔案 | 用途 |
|---|---|
| `.github/workflows/ci.yml` | CI：推到 `main`、`hotfix/*` 分支或開 Pull Request 時執行 |
| `.github/workflows/emergency.yml` | 手動執行的「緊急操作」：立刻部署最新版、退回舊版本 |
| `.github/workflows/security.yml` | 資安掃描：CodeQL、套件漏洞、金鑰外洩。Pull Request 與每週一執行 |
| `.github/dependabot.yml` | 每週自動開套件更新的 Pull Request |
| `.github/rulesets/main.json` | main 分支保護規則，匯入 GitHub 後生效 |
| `render.yaml` | Render 的服務設定：建置與啟動指令、健康檢查、環境變數 |
| `.node-version` | Node.js 版本（CI 和 Render 共用） |

**為什麼沒有「自動確認上線」的流程：** Render 設定成「commit 的所有 GitHub 檢查都通過才部署」，如果再加一個「等 Render 部署完成」的檢查，兩邊會互相等待，Render 永遠不會部署。所以上線確認放在「緊急操作」裡（它用 Deploy Hook 直接部署，不受檢查影響），平常則看後台「系統狀態」。

資安掃描也刻意不在推送到 main 時執行，避免突然公布的套件漏洞擋住緊急修復。

**CI 不需要任何密鑰。** 測試不會連到 Firebase 或 Gemini，所以 GitHub 上不用放金鑰。

---

## 一次性設定

### 1. 在 Render 建立服務

1. 到 [Render](https://render.com) 用 GitHub 帳號登入。
2. 點 **New → Blueprint**，選 `travel-LLM` repo。Render 會讀取 `render.yaml`。
3. 依提示填入這些環境變數，值和你本機 `.env` 裡的相同：

   | 變數 | 說明 |
   |---|---|
   | `GEMINI_API_KEY` | Gemini 金鑰 |
   | `FIREBASE_WEB_API_KEY`、`FIREBASE_AUTH_DOMAIN`、`FIREBASE_APP_ID` | Google 登入用的網頁設定 |
   | `ADMIN_EMAILS` | 管理員 Gmail |

   以下這些已經寫在 `render.yaml` 裡，不用填：
   - `FIREBASE_PROJECT_ID`、`TRUST_PROXY`
   - `USAGE_SALT`（Render 會自動產生隨機值）

4. 上傳 Firebase 服務帳戶金鑰：服務頁面 → **Environment → Secret Files → Add Secret File**。
   - 檔名填 `serviceAccountKey.json`。
   - 內容貼上你本機 `serviceAccountKey.json` 的全部內容。
   - 程式會從 `/etc/secrets/serviceAccountKey.json` 讀取，這個路徑已經在 `render.yaml` 設好。
5. 等第一次部署完成，記下網址，例如 `https://travel-llm.onrender.com`。

### 2. Firebase：允許新網域登入

Firebase Console → Authentication → 設定 → **授權網域** → 新增 `travel-llm.onrender.com`（換成你的網址）。

沒加的話，線上的 Google 登入會失敗。

### 3. GitHub：設定緊急操作用的密鑰

到 GitHub repo → **Settings → Secrets and variables → Actions**：

| 種類 | 名稱 | 值 |
|---|---|---|
| Secrets | `RENDER_DEPLOY_HOOK_URL` | Render 服務 → Settings → **Deploy Hook** 的網址（`https://api.render.com/deploy/srv-...?key=...`） |
| Variables | `SITE_URL` | 後端 API 網址，例如 `https://travel-llm.onrender.com`（結尾不要加 `/`） |

Deploy Hook 網址等於部署權限，只能放在 Secrets，不要貼到任何地方。如果外洩，到 Render 按 **Regenerate**，再更新 GitHub Secret。

### 4. 保護 main 分支

**先把 workflow 推上去，並讓一個 Pull Request 跑過一次檢查，再匯入規則。**

1. GitHub repo → **Settings → Rules → Rulesets → New ruleset → Import a ruleset**。
2. 選 `.github/rulesets/main.json`，按 **Create**。

生效後，所有修改都要開 Pull Request，並通過這四項檢查才能合併；也不能刪除或強制推送 main。一個人開發時可以自己合併，不需要別人核准。

| 必要檢查 | 來源 |
|---|---|
| `檢查（lint・型別・單元測試・啟動）` | ci.yml |
| `整合測試（Firebase 模擬器）` | ci.yml |
| `套件漏洞` | security.yml |
| `金鑰外洩` | security.yml |

另外到 **Settings → Advanced Security** 開啟 Dependabot alerts、Secret scanning 與 Push protection。

### 5. 確認代理設定（部署後做一次）

用管理員帳號登入線上網站 → 管理後台 → **系統狀態**，看「代理設定」那一列：

- **正常**：判斷出的 IP 是你自己的公開 IP（可以 Google「我的 IP」比對）。
- **顯示黃色警告**：IP 是 10.x、172.x、192.168.x 這類內部位址。這代表所有訪客會被當成同一個人計算 AI 次數。
  - 到 Render → Environment，把 `TRUST_PROXY` 改成 `2` 或 `3`，存檔後再看一次，直到顯示的是你的公開 IP。
  - 數字越大，越容易被人偽造 IP 來繞過訪客次數限制，所以用「剛好正確」的最小值。

---

## 平常怎麼改程式

一般修改：

```bash
git checkout -b feature/某功能
# …修改、本機測試…
git push -u origin feature/某功能
# 到 GitHub 開 Pull Request → CI 綠燈 → Merge → 自動部署
```

匯入分支保護規則後，不能再直接推送到 main。

部署進度可以在三個地方看：

- GitHub → **Actions**：CI 打勾，代表 Render 可以部署了（Render 會在幾分鐘內開始）。
- Render → 服務 → **Events**：每次部署的狀態。
- 管理後台 → **系統狀態**：「目前版本」會顯示線上的 commit，點下去可以看是哪次修改。

---

## 🚨 緊急狀況處理

先判斷是哪一種狀況，再照對應的步驟做：

| 狀況 | 最快的處理 | 需要的時間 |
|---|---|---|
| 剛部署的新版本壞了（白畫面、功能壞掉） | [A. 退回上一版](#a-退回上一版最快) | 約 1–3 分鐘 |
| 有 bug 要修，網站還能用 | [B. 緊急修復（hotfix）](#b-緊急修復hotfix) | 約 5–10 分鐘 |
| 要先讓網站停下來（資料出錯、被攻擊、正在處理資料庫） | [C. 開啟維護模式](#c-開啟維護模式) | 約 1 分鐘 |
| AI 費用暴增、被大量呼叫 | [D. 關閉或限制 AI](#d-關閉或限制-ai) | 立即（30 秒內生效） |
| 金鑰外洩 | [E. 更換金鑰](#e-金鑰外洩) | 約 5 分鐘 |
| 網站完全打不開 | [F. 網站打不開](#f-網站打不開) | 依原因 |

### A. 退回上一版（最快）

新版本有問題、又來不及修的時候，先退回去讓網站恢復正常，再慢慢修。

**方法 1：Render 一鍵退回（最快，不需要 GitHub）**

1. Render → 服務 → **Deploys**。
2. 找到出問題之前、最後一個正常的部署，按 **Rollback**，再按 **Rollback to this deploy**。
3. 大約 1–3 分鐘後網站恢復。

**方法 2：GitHub 緊急操作**

1. GitHub → **Actions → 緊急操作 → Run workflow**，填入：
   - action：`rollback`
   - commit：要退回的版本。在 GitHub 的 commits 頁面，或後台「系統狀態」找正常版本的前 7 碼。
   - reason：例如「首頁白畫面，退回上一版」。
2. 按 **Run workflow**。它會確認那個版本在 main 歷史裡，觸發部署，並等到線上版本變成它為止。

> **退回後一定要做：重新開啟自動部署。** 用以上兩種方法退回後，Render 都會**關閉自動部署**，免得下一次推送又把壞掉的版本部署上去。修好之後：
> 1. Render → 服務 → **Settings → Auto-Deploy**，改回 **After CI Checks Pass**。
> 2. 推一個修復的 commit（見 B），確認部署成功。
>
> 自動部署沒有重新開啟的話，之後推的修改都**不會**上線。

另外兩個限制：

- 退回到「加入 CI/CD 之前」的版本時，那些舊版的 `/api/health` 不會回報版本，所以緊急操作的「等待上線」會等不到而失敗。這時直接看 Render 的 Events 確認即可。
- Render 免費方案的舊建置只保留 7 天，太舊的版本不能一鍵退回，要用 B 的 `git revert` 方式。

### B. 緊急修復（hotfix）

```bash
git checkout main
git pull
git checkout -b hotfix/簡短描述        # 例如 hotfix/login-error

# …修改程式…

# 推之前在本機快速檢查（約 30 秒）
npm run typecheck
npm test

git commit -am "Hotfix: 修正登入錯誤"
git push -u origin hotfix/簡短描述
```

1. 推上去後，GitHub 會對 hotfix 分支跑 CI，確認修改沒有弄壞別的東西。
2. 到 GitHub 開 Pull Request 合併到 main。CI 綠燈後按 Merge，Render 會自動部署。
3. 後台「系統狀態」的版本變成你的 commit（或打開 `網址/api/health` 看 `commit`），就是修好了。

**想直接退掉某次壞掉的修改：**

```bash
git checkout main
git pull
git checkout -b hotfix/revert
git revert <壞掉的 commit>     # 產生一個「反向」的 commit，不會改寫歷史
git push -u origin hotfix/revert   # 開 Pull Request，合併後自動部署
```

**手邊沒有電腦時：**

1. 在 GitHub 網頁打開要改的檔案，按鉛筆圖示編輯。
2. 選 **Create a new branch**，名稱用 `hotfix/...`，然後 **Propose changes** → 開 Pull Request。
3. 等 CI 綠燈後 Merge。

**CI 本身壞掉（例如 GitHub 故障），但修復一定要上線：**

1. 先照上面把修復合併到 main。檢查無法執行而不能合併時，到 Settings → Rules 把規則暫時改成 **Disabled**，合併後立刻改回 **Active**。
2. GitHub → **Actions → 緊急操作 → Run workflow**：
   - action：`deploy-latest`
   - reason：寫清楚原因
   - **skip_checks**：只有在連快速檢查都跑不了的時候才勾，其他時候不要勾。

   沒勾 skip_checks 時，它會先跑型別檢查和單元測試，再直接觸發 Render 部署。

### C. 開啟維護模式

靜態頁面與已發布的景點目錄仍可瀏覽，API 回 503。健康檢查照常運作，所以部署不受影響。

1. Render → 服務 → **Environment** → **Add Environment Variable**：
   - `MAINTENANCE_MODE` = `1`
   - （選填）`MAINTENANCE_MESSAGE` = `系統升級中，預計 22:00 恢復`
2. 按 **Save Changes**。Render 會重新啟動服務，約 1 分鐘後生效。
3. 處理完畢後，把 `MAINTENANCE_MODE` 改成 `0` 或刪掉，再存檔。

維護模式開啟時，管理後台也進不去。如果要在維護期間修資料，用本機的 `npm run dev:backend` 與 `npm run dev:frontend` 連同一個 Firebase 操作。

### D. 關閉或限制 AI

不用部署，在後台就能處理：

1. 管理後台 → **等級權限**。
2. 把訪客（或所有等級）的「AI 行程規劃」「AI 旅遊問答」取消勾選，或把每日次數改成很小的數字。
3. 按 **儲存設定**，30 秒內全站生效。被擋下的請求不會呼叫 Gemini，所以不會產生費用。

網站本身已有全站每日額度，用完會自動暫停到隔天（見 `AI_DAILY_*`）。

情況更嚴重時：

- 到 [Google AI Studio](https://aistudio.google.com/apikey) 停用或刪除那把 Gemini 金鑰，所有 AI 功能會立刻停止。
- 或者開啟維護模式（C）。

### E. 金鑰外洩

| 外洩的是 | 處理 |
|---|---|
| Gemini 金鑰 | AI Studio 刪除舊金鑰並建立新的 → Render → Environment 更新 `GEMINI_API_KEY` → Save（會自動重啟） |
| Firebase 服務帳戶 JSON | Firebase Console → 專案設定 → 服務帳戶 → Google Cloud 中**刪除**那把金鑰並產生新的 → Render → Secret Files 更新 `serviceAccountKey.json` → 本機也換掉 |
| Render Deploy Hook | Render → Settings → Deploy Hook → **Regenerate** → 更新 GitHub Secret `RENDER_DEPLOY_HOOK_URL` |

另外兩件事：

- 金鑰如果被 commit 進 Git，光刪檔案不夠，歷史紀錄裡還有。一定要**作廢舊金鑰**。
- `FIREBASE_WEB_API_KEY` 本來就會出現在瀏覽器裡，不是密鑰，不需要處理。

### F. 網站打不開

依序檢查：

1. **免費方案在休眠**：Render 免費方案 15 分鐘沒人用就會休眠，第一次打開要等約 1 分鐘，期間可能看到 502。等一下再重新整理。
2. **Render → Events**：最近的部署是不是失敗了？失敗的部署不會影響舊版本；如果整個服務停了，看 Logs 的錯誤訊息。
3. **Render → Logs**：搜尋 `error`。常見原因：
   - `Unable to detect a Project Id` 或 `Could not load the default credentials`：Secret File `serviceAccountKey.json` 沒上傳，或檔名打錯。
   - `Out of memory`、`exited with status 137`、`Ran out of memory`：記憶體不夠，見下面「記憶體與方案」。
   - `GEMINI_API_KEY`：金鑰沒設定或已失效，AI 功能會失敗，但其他功能仍可使用。
4. **線上健康檢查**：瀏覽器打開 `https://你的網址/api/health`，應該看到 `{"ok":true,...}`。
5. 都看不出原因：先用 A 退回最後一個正常版本，再查。

---

## 記憶體與方案

Render 免費方案只有 **512 MB 記憶體**，超過會被強制重啟，使用者看到 502。

**曾經發生過的問題**：原本 AI 檢索用本機 embedding 模型，第一次提問時要多載入約 500 MB，伺服器因此被重啟。現在已改成：

- **Embedding 改用 Gemini API**，伺服器不載入任何模型。API 失敗或逾時時自動改用關鍵字搜尋，AI 助理照常回答。
- **AI 同時最多處理 3 個請求**，其餘排隊；排隊太多，或記憶體超過 450 MB 時，回覆「目前使用人數較多」，而不是讓伺服器當掉。
- **單一 Node 程序**，JS heap 上限 256 MB（`npm start`）。

本機實測（`npm run test:stability`：連續 20 題、5 題同時、2 次行程規劃）：

| | 修改前 | 修改後 |
|---|---|---|
| 啟動後 | 246 MB | 195 MB |
| 第一個問題後 | **769 MB**（超過上限） | 232 MB |
| 整個測試的峰值 | 769 MB | **249 MB** |

這些是 Windows 上量到的數字，Linux（Render）通常會再低一些。

**怎麼監控**

- 後台「系統狀態」顯示目前用量與啟動後的峰值。
- Render Logs 每 10 分鐘有一筆 `Memory` 紀錄。超過 400 MB 會出現 `Memory above warning threshold` 警告；因為記憶體而拒絕請求時，會出現 `AI busy, request rejected`。

**如果又出現 `Out of memory`**

先看 log 是哪個功能造成的，不要直接升級方案。暫時的處理方式有兩種：

- 把 `AI_MAX_CONCURRENCY` 調成 `2`。
- 把 `MEMORY_REJECT_MB` 調低。

---

## 前後端分離（Cloudflare Pages）

前端與景點目錄放到 Cloudflare 的 CDN，API 留在 Render。Render 休眠時，使用者仍可立刻瀏覽景點；AI 與登入同步要等它醒來。Render 僅提供 API，請使用 Pages 網址進入網站。

1. **先部署後端。** 這個版本要先在 Render 上線。
2. Cloudflare → **Workers & Pages → Create → Pages → Connect to Git**，選這個 repo：

   | 設定 | 值 |
   |---|---|
   | Production branch | `main` |
   | Build command | `npm run build:static` |
   | Build output directory | `dist` |
   | 環境變數 `API_BASE` | Render 網址，結尾不加 `/` |
   | 環境變數 `NODE_VERSION` | `24` |

3. Render → Environment：`CORS_ORIGINS` 填 Pages 網址，例如 `https://travel-llm.pages.dev`。
4. Firebase Console → Authentication → 設定 → **授權網域**，加入 Pages 網域（不含 `https://`）。
5. 打開 Pages 網址，測試瀏覽景點、Google 登入、AI 問答。
6. Cloudflare Pages → Settings → **Deploy hooks** 建立 `main` 的 hook，填到 Render 的 `PAGES_DEPLOY_HOOK_URL`。之後在後台修改景點，5 分鐘後會自動重建目錄。

注意：

- Pages 會在 commit 上回報檢查結果。Pages 建置失敗時，Render 也會因為 `checksPass` 而不部署，請先修好 Pages。
- 預覽部署的網址不在 `CORS_ORIGINS` 中，所以只能看靜態頁面，不能登入或使用 AI。這是刻意的。
- 目錄先顯示 CDN 的版本，再在背景向 API 更新，所以剛改的景點不會一直顯示舊資料。
- 訪客的行程與收藏存在瀏覽器，依網址分開。換到新網址後，沒登入的人看不到舊網址的資料；登入會員不受影響。

### 後端預熱

**自動進行，不用設定。** 打開網站時前端會先叫醒 Render，其他請求等後端醒來才送出。超過 2.5 秒會顯示「伺服器啟動中」，景點仍可瀏覽；最多等 2 分鐘。閒置 10 分鐘後回到分頁也會重新確認。後端啟動後會先載入景點與權限設定。

**選用：讓白天完全不休眠。** 用外部排程服務（例如 cron-job.org）定時呼叫：

| 設定 | 值 |
|---|---|
| 網址 | `https://你的服務.onrender.com/api/ready` |
| 間隔 | 每 10 分鐘（Render 閒置 15 分鐘會休眠） |
| 時段 | 每天 08:00–24:00，時區 Asia/Taipei |

- 免費時數是**每個 workspace 每月 750 小時**，用完後所有免費服務會停到下個月。上面的設定每月約用 504 小時；全天不休眠約 744 小時，幾乎沒有餘裕。
- 同一個 workspace 有其他免費服務時，時數會合併計算。用量看 Render 的 Billing 頁。
- Render 文件沒有說明是否允許定時呼叫來避免休眠。要穩定不休眠，付費方案才有保障。
- 不要用 GitHub Actions 排程來做：main 上的排程檢查可能影響 `checksPass` 部署。

來源：[Render Free](https://render.com/docs/free)（2026-12 查閱）。

---

## 監控與告警

| 看哪裡 | 內容 |
|---|---|
| 後台「系統狀態」 | 今日 AI 額度、最近 5 分鐘的錯誤與回應時間、記憶體、設定警告 |
| `/api/health` | 程式是否在執行（Render 使用） |
| `/api/ready` | 資料庫是否連得上，失敗回 503（結果快取 30 秒） |

**設定告警：** 在 Discord 或 Slack 建立 Incoming Webhook，網址填到 Render 的 `ALERT_WEBHOOK_URL`。這些情況會通知，同一種 30 分鐘內只通知一次：

- 全站 AI 額度用掉 80%、用完
- 最近 5 分鐘伺服器錯誤偏多
- 記憶體超過 `MEMORY_WARN_MB`
- 未處理的程式錯誤

**網站整個停掉時，它無法自己發通知。** 請另外用外部的監控服務檢查 `/api/ready`，設定見「後端預熱」。

---

## 備份與還原

```bash
npm run backup      # 所有集合與登入帳號，存到 backups/full-時間.jsonl.gz
```

- 備份含會員個人資料。請設定 `BACKUP_PASSPHRASE` 加密，密碼另外保存；忘記就無法還原。
- 建議每週一次，並在每次 migration 或大量修改前執行。每份另外複製到電腦以外的地方，30 天後刪除，和隱私說明一致。
- 本機的備份會自動刪除超過 30 天的檔案，但至少保留最新 3 份。

```bash
npm run restore -- backups/full-XXXX.jsonl.gz.enc                               # 預覽
npm run restore -- 檔案 --only destinations,settings                            # 只看部分集合
npm run restore -- 檔案 --apply --project 專案ID                                # 實際寫入
npm run restore -- 檔案 --apply --project 專案ID --auth                         # 一併補回登入帳號
```

- 還原前先開維護模式（C），並再備份一次目前的資料。
- 還原會覆寫備份中的文件，不會刪除備份之後新增的文件。
- 備份後才刪除帳號的會員，資料會跟著還原回來，還原後要再刪除一次。
- 每季在模擬器演練一次：`npm run emulators` 後，設定 `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`、`FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`、`FIREBASE_PROJECT_ID=demo-travel` 再執行還原，確認輸出的「目標」是模擬器。

### 清除舊的問答紀錄

舊版把每次問答存在 `chats`，新版不再寫入。新版上線後執行：

```bash
npm run purge:chats               # 只統計
npm run purge:chats -- --apply    # 永久刪除
```

---

## 相關環境變數

AI 額度、保留天數等完整清單見 README 的「環境變數」。

| 變數 | 用途 | 預設 |
|---|---|---|
| `TRUST_PROXY` | 部署在代理後面時要設，才能拿到訪客真正的 IP（數字＝信任幾層代理） | 不設定（本機） |
| `MAINTENANCE_MODE` | `1` 開啟維護模式 | 關閉 |
| `MAINTENANCE_MESSAGE` | API 維護訊息 | 「網站維護中，請稍後再回來。」 |
| `CORS_ORIGINS` | 允許呼叫 API 的前端網址 | 不允許跨網域 |
| `PAGES_DEPLOY_HOOK_URL` | 景點變更後重建 Cloudflare Pages | — |
| `ALERT_WEBHOOK_URL` | Discord／Slack 告警 | 只寫 log |
| `RENDER_GIT_COMMIT` | Render 自動提供，健康檢查與「系統狀態」用來顯示版本 | — |

## 本機重現 CI

推上去之前想先跑一遍 CI 會跑的檢查：

```bash
npm run lint
npm run typecheck
npm test
npm run build:static
npm run test:integration   # 需要 Java 25
```

需要真實 Firebase 或瀏覽器的端對端測試（`test:admin`、`test:accounts`、`test:import` 等）不在 CI 裡跑，因為它們需要金鑰，而且會寫入資料庫。重大修改時請在本機另外跑，方法見 README 的測試章節。
