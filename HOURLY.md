# GitHub Actions 每小時 TPASS 補訂

工作流程：`.github/workflows/hourly.yml`，每天每個整點排程（UTC 與台灣整點相同）。GitHub 排程可能延後或漏跑，不能保證整點搶票。

## 設定與啟用

在 repository Actions Secrets 設定 `KAMALAN_ACCOUNT`、`KAMALAN_PASSWORD`、`TPASS_HOURLY_CONFIG_JSON`。後者使用 `hourly.config.example.json` 格式，只接受單程、1 人，起訖站須使用官網名稱，時間兩端皆包含。舊的雙向 `TPASS_CONFIG_JSON` 僅供原本 probe 使用，兩者不混用。不要把實際通勤設定、帳密、登入狀態或訂單提交至公開 repo。

1. 手動執行 **TPASS hourly replenishment**，先保持 `book=false`，驗證 runner 能登入、完整讀取訂位與班次。
2. 確認沒有另一套自動補訂仍在執行，再將 repository Actions Variable `TPASS_HOURLY_ENABLED` 設成 `true`。此開關同時開放整點排程與手動正式提交。首次正式執行須核對官網結果。
3. 停止時將該變數設為 `false`。未啟用時 schedule 工作會略過，手動執行只能唯讀。

**目前限制：** 2026-12-06 的 repository runner 測試由葛瑪蘭回覆 HTTP 403 / Cloudflare，尚未證明 GitHub hosted runner 可以登入。先解決服務端允許的連線方式，再開啟正式排程；不要將「程式已提交」視為「無人值守已驗證」。不嘗試繞過網站封鎖。現有 Codex 排程應在 GitHub 接管前停止，兩者的鎖不互通。

## 行為

- 使用官網實際開放的日期，不寫死十四天；只選週一至五，排除政府辦公日曆的假日與補假，週末補班也不訂。
- 年度日曆由 [TaiwanCalendar](https://github.com/ruyut/TaiwanCalendar) 提供政府資料轉換的 JSON；原始出處為[政府資料開放平臺](https://data.gov.tw/dataset/14718)，該專案採 CC BY 4.0。每次驗證全年所有日期完整且不重複；下載失敗、尚未提供新年份或資料格式不符即停止。
- 讀取所有「未搭乘」日期和訂單；同日同方向已有時段內預約就跳過。只補缺票，優先最早有位班次，不取消、不換票、不訂付費票。
- 提交前重查訂單及座位；提交後從預約清單確認。結果不明會整次停止，不盲目重送。後續排程必須重新讀取官網訂位。
- 空白訂單日期選單暫時無法區分「沒有訂單」與「未載入」，會停止，不把它當零筆。UI 變更、驗證碼、登入失效或無法辨識票種均會失敗並留下簡短錯誤。
- workflow 使用 `tpass-booking` concurrency，與原 probe 共用，同 repo 不重疊；公開 log 僅輸出筆數與失敗階段，不上傳訂單或瀏覽器 artifacts。

## 驗證

`npm ci`、`npx playwright install chromium`、`node --test`。

本機用環境變數提供三項 Secrets 後，`node src/hourly.mjs` 只查詢；`node src/hourly.mjs --commit` 才會正式補訂。
