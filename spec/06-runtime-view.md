# 6 · 執行期視圖（Runtime View）

## 白話導讀

前面講的是「有哪些零件」，這章講「跑起來時它們怎麼一步步互動」。先用一張**使用者流程圖**看使用者整段體驗，再用三張**循序圖**看內部誰呼叫誰：①green-field 主流程、②架構半 propose-then-challenge、③format 反寫。

## 6.1 使用者流程圖（從白紙到卷宗）

```mermaid
flowchart TD
  A["白紙／一個念頭"] --> B["用白話說想做什麼"]
  B --> C{"意圖三軸<br/>夠成熟?"}
  C -->|否| D["覆述＋單一反問<br/>(依 StageGuide 引導生成)"]
  D --> B
  C -->|是| E["產出開場橋接圖<br/>Goal→Intent→Scenario→Capability"]
  E --> F{"要開始把系統畫出來?"}
  F -->|還沒| G["續釐清：旅程／影響地圖／能力切分"]
  G --> F
  F -->|點頭交棒| H["架構半：提案→問取捨→壓測→收斂"]
  H --> I["標準圖：架構總覽→時序→資料流→ER／狀態機／元件…"]
  I --> J["設計卷宗長大<br/>intent.md / architecture.md / diagrams/"]
  J --> K{"要改圖?"}
  K -->|口述／手繪＋format| H
  K -->|夠了| L["最少圖回答真正問題 = 一次完整成功"]
```

> 註：本圖以 `flowchart` 呈現使用者流程（user flow）。

## 6.2 循序圖①：green-field 主流程

```mermaid
sequenceDiagram
  actor U as 使用者
  participant Cl as 清洗通道
  participant C as 對談引擎(意圖半)
  participant R as 路由器
  participant T as StageGuide/題庫
  participant W as 卷宗寫入器

  U->>Cl: 用白話說想做什麼
  Cl->>C: 乾淨文字
  C->>T: 依(階段,三軸)取 StageGuide(goal/not-goal＋參考題庫)
  T-->>C: 提問方向＋範例＋結構鐵律
  C-->>U: 覆述＋單一問
  Note over U,C: 反問迴圈，三軸逐步成熟
  C->>R: 感知訊號物件 {phase, axisMaturity, intentCategory}
  Note over R: 純函式：比對規則表 → 查圖目錄(8.7)，不碰 LLM
  R-->>C: {primary, alternatives[0..2]}（剛好一張主圖＋≤2 備案）
  C->>W: 寫 intent.md ＋ diagrams/00-bridge.mmd ＋ README
  W-->>U: 渲染標準圖＋長大的卷宗
  C-->>U: 「要不要開始把系統畫出來?」（交棒邀請）
  U->>C: 點頭→進架構半；搖頭→續釐清
```

> **2026-07-04 修正**：本圖原把「寫 intent.md＋00-bridge.mmd」畫在交棒點頭**之後**，與 6.1 流程圖、4.3 的 P0 範例、10.4 退出條件（「一場短對話只產一張橋接圖即算完整成功」——前提是不交棒也成立）相矛盾。現已改為**先落盤再邀請交棒**，與其他三處及實作（SKILL.md 第 4 步）一致。

## 6.3 循序圖②：架構半 propose-then-challenge（盤問是閘門）

```mermaid
sequenceDiagram
  actor U as 使用者
  participant C as 架構半引擎
  participant T as 質詰劇本庫
  participant W as 卷宗寫入器

  C-->>U: PROPOSE 2-3 風格(白話講效果,不丟模式名)
  U->>C: 表達傾向
  C-->>U: ASK 用「會發生什麼後果」問取捨
  U->>C: 回答
  C->>T: 依 severity 取質詰
  alt 高風險 且 使用者同意壓測
    C-->>U: SURFACE 一輪一條白話「如果…會怎樣」
    U->>C: 回應或開洞
  else 低風險主張
    Note over C: 直接跳過盤問
  end
  C->>C: 收斂(未回應質詰記內部欄位,不當徽章)
  C->>W: 寫 architecture.md ＋ diagrams/*.mmd
```

## 6.4 循序圖③：format 反寫（兩層模型，互動層 P2.5）

```mermaid
sequenceDiagram
  actor U as 使用者
  participant V as 自製檢視器
  participant G as 幾何對位器(getBBox,不靠LLM)
  participant Cl as 清洗通道
  participant L as 意圖判讀(LLM)
  participant W as 卷宗寫入器

  U->>V: 在渲染圖上手繪(連線/寫字/圈/劃掉)
  U->>V: 按「整理 / format」
  V->>G: 手繪墨水 ＋ 節點/邊座標
  G-->>L: 帶錨點手勢清單(確定對到哪個框/邊)
  Note over G,L: 最易猜錯處用幾何「確定」算
  U->>Cl: 手寫文字／口述
  Cl->>L: 乾淨文字
  alt 手勢有歧義
    L-->>U: 「我理解成這樣，對嗎?」
    U->>L: 確認/修正
  end
  L->>W: 新 .mmd(加邊／subgraph／刪邊)
  W-->>V: 重畫乾淨圖、清空手繪層
```

## 6.5 帶錨點手勢（互動層的執行期資料）

幾何對位器把潦草墨水變成這份**帶錨點手勢清單**，再交給 LLM 判讀（schema 見第 8 章 `AnchoredGesture`）：

| 手勢 | 幾何判定 | 反寫成 Mermaid |
|---|---|---|
| 兩框間畫線 | 起點在框 A 內、終點在框 B 內 | `A --> B`（＋標籤） |
| 框旁／框上寫字 | 文字錨點落在某框 | 加標籤／改名 |
| 圈一群框 | 封閉曲線包住數框 | `subgraph 名稱 ... end` |
| 在框／線上劃掉 | 叉壓在某節點／某邊上 | 刪該節點／該行邊 |

> 口述改圖走同一條路，但**跳過幾何對位**（對象用講的直接指定），直接進到 LLM 判讀，接著改寫 `.mmd`，再重畫。
