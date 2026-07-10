# 開工 prompt（新 session 貼上即用）

這一頁只有一個用途：把下面圍欄裡的文字整段複製，貼進一個全新的 Claude Code session，開發就會從正確的地方接續。它假設你已 clear 上下文、什麼都不記得——所有需要的資訊都在文件包裡。

```
ultracode — 以 dynamic workflow 開發 jarvis app v1。

【入口】先讀 docs/devplan-app-v1/README.md（接續開發指南與現況快照），再讀 docs/devplan-app-v1/06-tasks.md 的任務總覽表。這包文件自足，不需要任何先前對話紀錄。

【執行規則】
1. 挑卡：從任務總覽表挑最前面「待做」且依賴都已「完成」的卡；動工前把該卡狀態改成「進行中」，完成後改「完成」並在卡末附驗收證據（測試輸出、截圖或決策紀錄連結）。
2. 需要產品擁有者的卡（如 T-01 ADR 拍板、T-06 真機驗證、T-08 發版前置物）：先把要拍板或要操作的東西整理成可直接決定的形式，再一次問清，不要零碎追問。
3. 平行派工：互相獨立的卡用 Workflow（dynamic workflow）同時跑——例如 Wave 2 的 T-09 到 T-13 五個移植模組一個 workflow 平行做；每張卡照它的「執行者」欄分級（機械移植派 sonnet 級 subagent，跨模組整合與對談口吻由主 agent 親做）。
4. 每張卡固定收尾：實作 → code-reviewer 審查 → 修 CRITICAL 與 HIGH → 向我報告結果；我說 /ship 或「commit」才准 commit（conventional commits、不加 AI 署名）。
5. 衝突裁決：一律以 docs/devplan-app-v1 為準；spec/ 尚未涵蓋的新形態內容以 docs/devplan-app-v1/ 為準，並更新到 spec；06-tasks 與 01～05 號文件衝突時以該五份為準並回報修正 06-tasks。
6. 紀律：長任務每完成一階段報一行進度；撞到用量限制就等待重試、不放棄不留半成品；先驗證、再宣稱；對談用 zh-TW 白話，必須是正式書面敘述，不接受速記和未經解釋的簡稱，也不接受只給出一系列名詞清單而未解釋，程式識別字與 commit 訊息用英文。

這段 prompt 若有更新，隨手回寫本檔，以便 clear context 後隨時找得到。

【現在開始】報告目前任務總覽表的狀態（哪些卡可做、哪些卡需要我），然後從第一張可做的卡開工。
```

補充說明（給貼 prompt 的你，不用貼進去）：

- 開頭的「ultracode」一詞就是授權新 session 使用多代理 workflow 的開關，請保留。
- 執行規則第 5 條「一律以 docs/devplan-app-v1 為準」是 Wave 0 過渡期的裁決順位（spec 尚未回寫、devplan 反映已拍板決定，且規則本身要求「並更新到 spec」）；T-02 完成回寫後，恢復專案 CLAUDE.md「spec/ 是唯一權威」的常態。
- 執行規則第 4 條的收尾流程未逐字列出 TDD，但專案 CLAUDE.md 與本包 README 的「測試先行」規範仍然生效，實作卡照常先寫測試再實作。
- 第一張卡是 T-01（ADR-12、13、14 正式拍板），需要你本人逐份確認——新 session 會把三份草稿的要點整理給你拍板，拍完才會動 spec 與程式。
- 若你想跳過某張卡或改順序，直接在 prompt 末尾加一句即可（例如「T-08 我自己處理，跳過」）。
