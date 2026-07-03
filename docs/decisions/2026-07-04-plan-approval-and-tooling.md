# 2026-07-04 · 核准開發計畫、工具選型與設計階段收尾

## 背景

spec 於 2026-07-03 定稿後，進入「把規格變成會動的產品」的準備：`CLAUDE.md` 補了開發準則，`docs/PLAN.md` 把全部開發工作拆成 20 個元件、11 個派工波次。PLAN 留了四個待裁決問題：目錄配置、subagent 來源、Mermaid 語法檢查選型、O-3 設計約束的收尾方式。

## 決定

1. **核准 `docs/PLAN.md`**，照其元件分解與波次派工開工。
2. **目錄配置**：原始碼住 `src/jarvis/`，開發時用安裝腳本佈到 `.claude/skills/jarvis/`。
3. **Mermaid 語法檢查（C-06）採 `mmdc`（mermaid-cli）真渲染**，捨較輕的 node `parse()` 方案。
4. **spec/02 的 O-3（只設計、不寫產品程式碼）於 2026-07-04 結束**——它的任務（spec 定稿並通過審查）已完成，spec/02 已同步註記。
5. **subagent 先用 everything-claude-code 外掛現貨**（多數 worker 是 sonnet、doc-updater 是 haiku、planner／architect 是 opus）；審閱時未另作裁示，接受計畫預設，日後需要專案自訂 worker 再議。

## 理由

- `mmdc` 真渲染雖然比純解析重（依賴 headless 瀏覽器、跑得慢），但驗的是「實際畫得出來」，最貼近使用者真正看到的結果——寧可慢，驗得真。
- 目錄配置同時守住「/src 放原始碼」的 repo 規範與「skill 要住在 `.claude/skills/`」的宿主需求，用一支安裝腳本橋接，不留雙份真相源。
- O-3 是階段性約束，不是永久原則；spec 定稿＋審查通過即目的達成。如實記錄結束時點，比默默刪掉誠實（對應產品自己的鐵律：不藏洞）。
