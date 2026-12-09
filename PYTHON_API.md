# 本機 Python API

2026-12-09 依實際網頁操作更新：確認視窗以可見確認文字定位，不假設具有 dialog 角色；確認後直接解析未搭乘訂單，不依賴成功提示。提交逾時會先查訂單，只有唯一新增的同日、同方向、同班次月票才視為成功；無法確認則停止，不重送。正常提交亦核對座號。Python 使用 Playwright 載入動態頁面，再由 Python parser 解析訂單；不會自動繼承 ChatGPT 分頁的登入狀態。

GitHub Actions 的 **Python API tests and connectivity** 分開執行單元/API 測試與公開登入頁連線測試。push 會觸發；也可手動執行。CI 不使用會員憑證、不登入、不訂票、不啟動對外 API。HTTP 403、錯誤頁或非預期轉址會讓連線工作明確失敗；單元測試成功不代表網站可登入。

Python 3.12 + FastAPI + Playwright，僅監聽 `127.0.0.1:8765`。不使用代理或更改瀏覽器識別來繞過封鎖。2026-12-07 已用這台 Windows 的 Python 瀏覽器測試官網登入頁 HTTP 200；尚需使用者登入完成訂單實測。

## 啟動

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r python_api/requirements.txt
.\.venv\Scripts\python.exe -m playwright install chromium
.\start-api.ps1
```

也可用 `TPASS_CHROMIUM_PATH` 指定已安裝的 Chromium。設定放在 `private/hourly-config.json`，格式同 `hourly.config.example.json`；不提交私人設定。API 金鑰首次啟動自動產生於 `private/api-token.txt`。`private/` 可能隨所在 OneDrive 資料夾同步；不保存會員密碼或 cookie 到磁碟。

API 文件：http://127.0.0.1:8765/docs 。點 Authorize，填入本機金鑰（X-API-Key）。

1. `POST /login` 開啟獨立瀏覽器，人工登入並進入宜蘭 TPASS 區。登入狀態僅在記憶體，重啟需要重登；不讀取 Codex 瀏覽器 cookie。
2. `GET /orders` 查完整未搭乘訂單。
3. `POST /check`，body `{"commit":false}`：唯讀檢查可訂日期、假日、空位與缺票。
4. 停止其他補訂排程後，`PUT /scheduler`，body `{"enabled":true,"other_schedulers_stopped":true}`。每個台灣整點補訂，已有符合時段的票會跳過，提交結果不明即停止，確認訂單前不重送。
5. `GET /status` 查啟用狀態、下次執行與結果；`PUT /scheduler`，body `{"enabled":false}` 停止。

手動正式補訂：啟用後 `POST /check`，body `{"commit":true}`。

電腦與服務需保持執行，不設定自動開機／登入。重啟預設關閉排程；登入失效或網站異常也會關閉排程，需在狀態頁核對，完成唯讀檢查後重新啟用。目前不另外發送 email 或推播。公開接口只有健康檢查與 API schema，訂單及控制端點需金鑰，無跨來源權限。請勿轉發此 port 到外網。

日曆採用 [TaiwanCalendar](https://github.com/ruyut/TaiwanCalendar) 的政府日曆 JSON（原始出處：政府資料開放平臺 dataset 14718，CC BY 4.0）；缺年份、資料不全或下載失敗會停止。僅週一至五，排除日曆假日及補假。空白訂單日期選單無法證明零筆時也會停止。

測試：`.\.venv\Scripts\python.exe -m pytest python_api/tests -q`。
