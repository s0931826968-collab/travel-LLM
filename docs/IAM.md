# 權限與金鑰（最小權限）

## 網站角色

| 角色 | 來源 | 可以做 |
|---|---|---|
| 系統管理員（owner） | `ADMIN_EMAILS` | 全部，包含指派管理員、刪除帳號、修改等級權限、查看操作紀錄 |
| 管理員（admin） | 系統管理員在後台指派 | 景點、匯入、精選、回收桶、系統狀態、會員等級調整與停用 |
| 會員 | Google 登入 | 只能讀寫自己的資料 |

權限一律在後端檢查。管理操作寫入 `auditLogs`，保留 365 天。

## Google Cloud 服務帳戶

Firebase Console 產生的預設金鑰（`firebase-adminsdk-…`）權限很大。建議網站和備份各用一個受限的帳戶：

| 服務帳戶 | 角色 | 放在哪裡 |
|---|---|---|
| `travel-web` | Cloud Datastore User（`roles/datastore.user`）<br>Firebase Authentication Admin（`roles/firebaseauth.admin`） | Render 的 Secret File |
| `travel-backup` | Cloud Datastore Viewer（`roles/datastore.viewer`）<br>Firebase Authentication Viewer（`roles/firebaseauth.viewer`） | 只放在執行備份的電腦 |

網站需要 Authentication Admin，因為後台可以停用、強制登出和刪除帳號。

### 更換步驟

1. Google Cloud Console → IAM 與管理 → 服務帳戶 → 建立 `travel-web`，只給上表的兩個角色。
2. 金鑰 → 新增金鑰 → JSON。
3. 先在本機測試：把 `GOOGLE_APPLICATION_CREDENTIALS` 指向新檔案，執行 `npm run dev`。確認景點列表、登入、AI 問答、後台帳號管理都正常。
4. 更新 Render → Environment → Secret Files 的 `serviceAccountKey.json`，部署後打開 `/api/ready`，應回 `{"ok":true,"database":true}`。
5. 線上正常運作一天後，再停用舊金鑰；沒有問題才刪除。

`firebase deploy`、建立索引等管理工作需要更大的權限，請用自己的 Google 帳號執行，不要為此提高 `travel-web` 的權限。

## 其他金鑰

- **Gemini**：在 Google Cloud 把金鑰限制為只能呼叫 Generative Language API，並設定預算通知。網站的全站額度是第一道防線，預算通知是第二道。
- **Firebase Web API key** 會出現在瀏覽器，不是密鑰。可以在 Google Cloud 限制 HTTP 來源網域；限制時要同時加入 `你的專案.firebaseapp.com`，否則 Google 登入會失敗。
- **Deploy Hook、告警 Webhook**：網址本身就是密鑰，只放在 Render 或 GitHub Secrets。
- 建議每半年更換一次服務帳戶金鑰，懷疑外洩時立刻更換。步驟見 [CICD.md](CICD.md#e-金鑰外洩)。
