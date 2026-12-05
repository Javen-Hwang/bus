# TPASS booking planner

葛瑪蘭 TPASS 缺票規劃工具（第一階段）。目前只離線規劃，不登入、不送出訂位、不取消或替換班次。

## Node.js 22+
將 `config.example.json` 複製到 `private/config.json`，填入兩個方向的精確站名及時間。設定 weekdays 為 [1,2,3,4,5]、daysAhead 為 14、passengers 為 1。個人通勤時間及卡片識別資料不要提交到公開 repo。

```sh
node --test
node src/cli.mjs --targets
node src/cli.mjs --snapshot private/reservations.json
```

Snapshot 格式：{ "complete": true, "queriedAt": "ISO timestamp with offset", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "reservations": [{"date":"YYYY-MM-DD","origin":"站名","destination":"站名","time":"HH:mm","status":"confirmed"}] }。只接受 confirmed / cancelled（其他狀態停止）。資料必須由指定 TPASS 完整查詢取得，不能將離線資料當作正式訂票依據。查詢時間不得超過五分鐘且不可在未來。

## 上線前
驗證網站規則及自動操作是否允許；登入後確認指定 TPASS、分頁、日期邊界、站名、狀態及班次。先實作唯讀 adapter；再驗證提交前重查、提交後確認及結果不明即停止。禁止盲目重送。無帳密或 cookie 放在 Git、聊天、公開 artifacts。GitHub Secrets 只在確認實際登入需求後設定。

預定 UTC cron: 0 16 * * *（台灣每日 00:00）；排程目前停用。GitHub Actions 不保證準時。週一至週五含國定假日，今天到今天+14天（含），略過已發車班次。網站實際可訂範圍待驗證。
