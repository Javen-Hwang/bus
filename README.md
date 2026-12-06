# TPASS booking planner

葛瑪蘭 TPASS 缺票規劃工具，另提供手動觸發的 Playwright 登入探測。登入後的指定卡片、歷史訂位與班次查詢仍待驗證。

## Node.js 22+
將 `config.example.json` 複製到 `private/config.json`，填入兩個方向的精確站名及時間。設定 weekdays 為 [1,2,3,4,5]、daysAhead 為 14、passengers 為 1。個人通勤時間及卡片識別資料不要提交到公開 repo。

```sh
npm ci
npx playwright install chromium
node --test
node src/cli.mjs --targets
node src/cli.mjs --snapshot private/reservations.json
```

Snapshot 格式：{ "complete": true, "queriedAt": "ISO timestamp with offset", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "reservations": [{"date":"YYYY-MM-DD","origin":"站名","destination":"站名","time":"HH:mm","status":"confirmed"}] }。只接受 confirmed / cancelled（其他狀態停止）。資料必須由指定 TPASS 完整查詢取得，不能將離線資料當作正式訂票依據。查詢時間不得超過五分鐘且不可在未來。

## 手動驗證

已在登入後查詢「預約劃位」和「查詢預約/搭乘」。班次查詢使用官網站名「壯圍站」及「臺北站」，從可接受時段的起始整點查詢，再比對時段的起訖時間。抽查時，訂位紀錄的日期選單沒有選項，頁面也沒有可確認特定卡片或證明查詢完整的資訊。

在 GitHub Actions Secrets 設定 `KAMALAN_ACCOUNT`（電子信箱或行動電話）、`KAMALAN_PASSWORD` 與 `TPASS_CONFIG_JSON`（同 `config.example.json` 的格式，起訖站使用官網站名，兩筆 trips 的順序為去程、回程）。各方向可在 `time` 之外提供 `earliest` 和 `latest`，兩端皆包含，且 `time` 必須落在其中。接受時段內的既有確認訂位會算作該方向已訂。確認服務允許自動操作後，可手動執行 **TPASS read-only probe**。CI 只輸出查詢結果的筆數，使用一次性瀏覽器工作階段。

## 本機狀態頁

以環境變數設定上述三項值後，執行 `node src/probe.mjs`，用瀏覽器開啟 `private/status.html`。每個符合條件的日期顯示去程、回程和班次座位資訊，並將尚無法核對的訂位標示為「訂位未核對」。頁面是當次查詢快照。此檔案與個人通勤設定保留在本機，沒有公開發佈。

## 上線前

1. 確認網站自動操作規則，登入後以單張指定且有效的宜蘭 TPASS 核對卡片、完整訂位紀錄及分頁、日期範圍、狀態、兩方向的精確站名及班次。以唯讀測試核對目標期間內的缺票。
2. 驗證單筆正式訂位。提交前重查同一張卡和同一班次，提交後從訂位紀錄確認。結果不明時停止，禁止盲目重送。流程只補缺票，不取消或更改班次。
3. 完成以上驗證並接好正式命令後，才啟用 `0 16 * * *`（UTC，台灣每日 00:00）。GitHub Actions 的實際啟動時間可能延後。搭乘日期限週一至週五，包含落在平日的國定假日，使用今天至今天加 14 天的範圍，略過已發車班次。

## 查核未來 14 個平日

`node src/fill.mjs` 從明天起計算 14 個週一至週五，逐程核對官網的「未搭乘」預約，再查詢缺程的班次。官網尚未開放的日期會獨立計數。GitHub Actions 的 **TPASS 14 weekdays read-only check** 為手動唯讀工作流程。GitHub-hosted runner 曾在開啟葛瑪蘭登入頁時收到 HTTP 403。

在可以正常開啟官網且已完成驗證的環境，`node src/fill.mjs --book` 另提供補訂模式。它需要 `TPASS_PERSISTENT_DIR` 指向專用且跨執行保留的目錄，同一帳號須由一個排程執行。送出後無法回查成功時，待確認標記會阻止後續送出。清除標記前須在官網確認實際結果。
