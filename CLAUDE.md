# 處理原則

- Keep the first pass thin, modular, and architecture-first.
- Summarize plan first, then inspect repo, then implement.
- Consistency first: canonical 路徑、欄位名、術語一旦變更，應同步更新 source code / docs / demo / spec；除非明確要求相容，否則不要長期保留雙軌命名。
- Decisions, 討論過程中我回覆的重要決策, 按照 ./docs/decisions/README.md 的規範記錄

## 文件放置原則

- `/docs`:
  - 放與我溝通、幫助我理解設計、用來評估是否採用的說明文件
  - 這些文件預設是給我閱讀與討論用
- `/spec`:
  - 放正式規格、公開合約、測試案例與會影響後續開發協作的資訊
  - 這些文件是未來所有開發與協作者都應依循的基準

# General Rules

- Write docs / comments / answer (in chat) in Traditional Chinese (zh-TW) please.

# Repo Structures

- /docs:    說明文件
- /spec:    規格文件
- /src:     source code；預設技術棧為 shell＋agent skill＋HTML/JS＋Python，除非其他程式語言有明顯優勢（2026-07-03 拍板，見 docs/decisions/）
- README.md

# 開發準則

開工前先讀 `docs/PLAN.md`（元件分解與派工）；規格衝突一律以 `spec/` 為準。

## 程式風格

- 沿用全域規則：不可變資料（回傳新物件、不就地修改）、小函式（<50 行）、多小檔優於少大檔（單檔 <400 行為原則）、錯誤明確處理、邊界輸入一律驗證。
- Python 一律寫 type hints；決定性元件（路由器、門檻判斷、選圖映射）寫成純函式——同樣輸入永遠得到同樣輸出，才能寫單元測試。
- LLM 產出與檔案讀寫的邊界都要過 schema 驗證（spec/08 §8.8）；驗證不過就 fail-closed（明確報錯或退保底），不得吞錯、不得偽裝正常。
- 依賴極簡：Python 優先用標準庫（schema 驗證可用 `jsonschema`）；不引入資料庫、不引入重框架。
- 測試先行（TDD）：把 spec/10 的 15 條不變式寫成可跑的檢查，不是嘴上說有做。

## 架構原則

- **spec/ 是唯一權威**：實作與任何文件衝突時以 spec/ 為準；要改 spec 本身，先記 ADR（spec/09）或決策紀錄（docs/decisions/）再動手。
- **三種落地形態**（spec/05 §5.4）：對談心臟＝主迴圈 skill；自主旁支（種子抽取、一致性檢查）＝subagent；高頻可窮舉的決策（選圖映射、成熟度門檻）＝LLM 之外的真實腳本。
- **持久靠檔案**：卷宗與 `.design/session.json` 是真相源，不依賴 LLM 跨回合記憶。
- 資料（圖目錄、路由規則、StageGuide）與程式分離：資料是版本化 JSON，程式只讀取與驗證。

## 禁止事項

- 禁止讓 LLM 做「最後選哪張圖」的映射（ADR-1）；禁止把 23 張圖目錄整份餵給說話層。
- 禁止單輪列 >3 個圖名、或要求使用者按名稱選圖（不變式 1）。
- 禁止近似圖漏 `approxNote`（ADR-3）；禁止宣告模式切換（不變式 11）。
- 禁止未過清洗通道的不可信文字直接餵 LLM（不變式 9）。
- 禁止寫入使用者既有檔案（O-1；卷宗目錄除外）；禁止 hardcode 秘密。
- 禁止 AI 疊影重畫、禁止 AI 動人畫的元素（ADR-12 兩軌：同輪整批替換、跨輪語意鍵 upsert）；舊禁令「禁止保存手擺位置」（ADR-2）已被 ADR-12 取代——保住人手排的版面如今是核心要求。

## Subagent 分工原則

- **主 agent 負責**：跨模組整合、架構決策、spec 解讀、SKILL.md 主迴圈的對談行為與口吻（產品靈魂所在）、最終驗收把關。
- **subagent 負責**：邊界清楚的獨立任務——單一模組實作（純函式腳本）、測試撰寫、程式審查、文件更新。
- 實際可用的 subagent 由 everything-claude-code 外掛提供（呼叫名 `everything-claude-code:<name>`），模型已分級：planner／architect＝opus，多數 worker（tdd-guide、code-reviewer、python-reviewer、security-reviewer…）＝sonnet，doc-updater＝haiku。派工優先用 sonnet／haiku 級省 token。
- 獨立元件盡量平行派工（一則訊息同時發多個 Task）；每個元件的建議執行者與波次見 `docs/PLAN.md`。
- 每個元件完成後照全域流程走：實作 → code-reviewer 審查 → 修 CRITICAL/HIGH → conventional commit。 