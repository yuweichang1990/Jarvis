# 3 · 系統脈絡與範圍（Context and Scope）

## 白話導讀

這章畫出「系統的邊界」——誰在外面跟它互動，它又碰到哪些外部東西。下面這張就是 **C4 的第一層：系統脈絡圖（C1）**，用 Mermaid `flowchart` 近似呈現（Mermaid 無原生 C4 型別）。

## 3.1 業務脈絡（C1 系統脈絡圖）

```mermaid
flowchart TB
  user["使用者<br/>(獨立開發者／產品人)"]

  subgraph sys["設計共探器 (Design Companion)"]
    dc["對談優先的設計共探技能<br/>意圖半反問 + 架構半共同設計"]
  end

  cc["Claude Code Runtime<br/>(LLM turn 宿主)"]
  fs["檔案系統<br/>設計卷宗：intent.md / architecture.md / diagrams/"]
  prev["Mermaid 預覽<br/>(Claude Code 原生，唯讀)"]
  viewer["自製 Mermaid 檢視器<br/>(手繪覆蓋層, P2.5)"]
  code["(選配) 現成程式碼庫<br/>brown-field 種子, P4"]

  user -->|① 白話描述想做什麼| dc
  dc -->|② 覆述＋單一問| user
  dc -->|③ 讀寫 .md / .mmd| fs
  fs -->|渲染| prev
  dc -.->|運行於| cc
  user -->|④ 手繪標註／口述改圖| viewer
  viewer -->|⑤ format 反寫新 .mmd| dc
  code -.->|⑥ 預填架構結構圖種子| dc
```

> 註：本圖以 `flowchart` 近似呈現 C4 Context（C1）；Mermaid 無原生 C4 型別。

## 3.2 外部角色與系統（脈絡清單）

| 對象 | 種類 | 互動 | 輸入／輸出 |
|---|---|---|---|
| **使用者** | 人 | 用白話聊天、手繪／口述改圖 | 進：自然語言、手勢、口述；出：問句、圖、卷宗 |
| **Claude Code Runtime** | 宿主 | 提供 LLM turn | 進：prompt；出：模型回應 |
| **檔案系統** | 外部系統 | 卷宗的讀寫 | 出：`.md`／`.mmd`／README 索引 |
| **Mermaid 原生預覽** | 外部系統 | 純讀圖 | 進：`.mmd`；出：唯讀渲染 |
| **自製 Mermaid 檢視器** | 受控子系統（P2.5） | 手繪標註＋format | 進：手繪墨水；出：帶錨點手勢→新 `.mmd` |
| **現成程式碼庫**（選配） | 外部系統（P4） | brown-field 種子 | 進：import／符號邊；出：預填結構圖種子 |

## 3.3 範圍邊界（在內 / 不在內）

**在範圍內：**
- 對談 → 標準圖的引擎（意圖半＋架構半）。
- 決定性選圖路由器、版本化 StageGuide／參考題庫、設計卷宗寫入。
- 圖互動層（兩層模型：口述／手繪 + format 反寫）。

**明確不在範圍內：**
- **draw.io 式像素級自由排版／模型驅動編輯器**（已否決的選項 3，見 ADR-2）。
- 自製的泛用節點毛球圖（已丟棄）。
- 讀程式碼長圖作為**主**體驗（brown-field 僅選配種子）。
- 本機「圖庫／圖牆」（檢視器是預覽＋互動畫布，不是圖庫）。
