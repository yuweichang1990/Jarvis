# 檢視器幾何對位設計（P2.5 前置，一頁版）

## 白話導讀

這頁講清楚 P2.5 互動層「最容易猜錯的那一段」怎麼用**確定的算法**做掉：使用者在圖上亂畫，系統要知道他碰到了哪個框、哪條線——這件事不靠 AI 猜，靠幾何算（getBBox）。算完才把「帶錨點的手勢」交給後面的改寫器。對應 spec ADR-2 與 §6.4–6.5、§8.1 的 `AnchoredGesture`。

## 兩層結構

- **底層**：Mermaid 渲染出來的 SVG（唯讀）。渲染完立刻掃 DOM 建「座標登記簿」：每個節點（`g.node`，id 含 Mermaid 節點名）記 `getBBox()` 換算後的絕對矩形；每條邊（`g.edgePath`）記折線點列與其 id。
- **上層**：透明覆蓋層（canvas）收 pointer events，一筆＝一條點列（stroke）。**文字一律打字輸入**（決議 6）：點一下出現輸入框，不做手寫辨識。

## 四種手勢的判定規則（全部確定算，無 LLM）

| 手勢 | 判定 | 產出 |
|---|---|---|
| 連線 | 筆畫起點落在框 A 內（含 8px 容差）、終點落在框 B 內、A≠B | `{kind:"connect", from:A, to:B}` |
| 寫字 | 文字框的錨點距離最近的框 ≤ 容差 → 該框；否則距最近的邊 ≤ 容差 → 該邊 | `{kind:"label", target, text}`（text 先過清洗通道） |
| 圈選 | 筆畫頭尾距離 < 筆畫長的 15%（視為封閉曲線）→ 中心點落在多邊形內的框全收 | `{kind:"group", members[], name?}` |
| 劃掉 | 筆畫有自交（打叉）且 ≥80% 的點落在某框內或距某條邊 ≤ 容差 | `{kind:"delete", target}` |

## confidence 怎麼算（歧義先問的依據）

- 基準 1.0，按「證據弱化」扣分：起終點只擦到框緣（在容差帶內而非框內）−0.2；最佳候選與次佳候選的距離差 < 容差的 2 倍（有第二個合理解讀）−0.3；圈選曲線封閉度差（頭尾距離 15%–30%）−0.2。
- **低於 0.6 → 不動手，先問**（「我理解成把 A 連到 B，對嗎？」），使用者確認後 confidence 視為 1.0 再進改寫。門檻與 schema 的 `confidence` 欄位對齊。

## format 反寫的接力（誰做什麼）

1. 覆蓋層把墨水變成 `AnchoredGesture[]`（上表，全幾何）。
2. 按「整理／format」→ POST `/format` 給本機檢視器伺服器（Python 標準庫 http.server，不引框架）。
3. 伺服器呼叫改寫器 `rewrite_mmd(現有 mmd, gestures, 清洗後文字)`：四種手勢的改寫是**確定性**的（加邊／建 subgraph／刪節點或邊／改標籤）；回新 mmd 或（低 confidence 時）一句確認問句。
4. 新 mmd 經 mmdlint 過了才落盤（走卷宗寫入器）、重渲染、清空墨水層。**手擺位置不保存**（ADR-2：整理的是意思不是位置）。

## 口述改圖（同一條路、跳過幾何）

「在 App 和媒合中間加一個 cache」由 skill 的 LLM 判讀成同一份 `AnchoredGesture[]`（對象用名稱對應到節點 id、confidence=1.0），走同一個 `rewrite_mmd`——兩條入口一個出口，行為必然一致（驗收 9）。

## 技術選型（守 repo 技術棧）

純 HTML＋JS（無框架）；Mermaid 用 repo 既有 node_modules 的套件本機供應；伺服器用 Python 標準庫；E2E 用 Playwright（devDependency）。
