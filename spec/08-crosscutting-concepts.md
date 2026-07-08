# 8 · 跨切面概念（Cross-cutting Concepts）

## 白話導讀

這章放「貫穿整個系統、不屬於單一零件」的東西：核心的**資料模型**（用 UML class 圖畫記憶體裡的領域物件、用 ER 圖畫存進卷宗的結構）、圖目錄、護欄、清洗通道、StageGuide 提問機制。資料模型是實作的骨架，建議優先看。

## 8.1 領域資料模型（UML class 圖）

這是對談引擎在一場對談裡維護的會談狀態與相關物件（它們實際怎麼存、怎麼確保符合這份 schema，見 8.8）：

```mermaid
classDiagram
  class SessionState {
    +Phase phase
    +IntentCategory intentCategory
    +string lastUserIntent
    +DossierRef dossier
    +bool challengeConsent
  }
  class IntentAxes {
    +Axis problemAndAudience
    +Axis userFlow
    +Axis businessValue
  }
  class Axis {
    +float maturity
  }
  class Contradiction {
    +string description
    +bool resolved
  }
  class Card {
    +CardType type
    +List~string~ unresolvedFields
  }
  class ValueCard {
    +ValueStatus status
  }
  class CatalogEntry {
    +string id
    +Half half
    +Stage stage
    +MermaidType mermaidType
    +Fidelity fidelity
    +string approxNote
    +SeedStrength seed
    +Priority priority
  }
  class RouterRule {
    +Condition when
    +string primaryId
  }
  class DiagramInstance {
    +string catalogId
    +string file
    +RenderState state
  }
  class Challenge {
    +string angle
    +Severity severity
    +bool answered
  }

  SessionState "1" --> "1" IntentAxes
  IntentAxes "1" --> "3" Axis
  Axis "1" --> "*" Contradiction
  SessionState "1" --> "*" Card
  SessionState "1" --> "*" DiagramInstance
  SessionState "1" --> "*" Challenge
  Card <|-- ValueCard
  RouterRule "1" --> "1" CatalogEntry : selects primary
  RouterRule "1" --> "0..2" CatalogEntry : alternatives
  DiagramInstance "*" --> "1" CatalogEntry : instanceOf
```

**列舉型（enum）約定：**
- `Phase` = `intent_open` | `intent_clarify` | `capability_split` | `arch_design` | `arch_drilldown` | `ops`
- `IntentCategory`（LLM 每輪從對話判讀出的「使用者此刻想談什麼」，**取自固定清單**，是路由器的輸入）= `who_or_pain` | `user_flow` | `business_value` | `capability` | `structure` | `interaction` | `data` | `lifecycle` | `dependency` | `ops_concern` | `unclear`
- `Half` = `intent` | `architecture`
- `CardType` = `intent` | `flow` | `value`
- `ValueStatus` = `assumption` | `validated`（價值卡誠實標假設 vs 已驗證，**絕不腦補預設**）
- `MermaidType`（**圖的「呈現法」，不全是 Mermaid 原生型別**）= `sequenceDiagram` | `erDiagram` | `stateDiagram-v2` | `classDiagram` | `journey` | `flowchart` | `mindmap` | `table`。其中 `table` 指 markdown 表格，`mindmap` 是 Mermaid 的 mindmap；這份清單裡，真正能讓 Mermaid 原生畫準的只有 6 種（見 8.7）。
- `Fidelity` = `native` | `approximate`（`approximate` 時 `approxNote` 必填）
- `SeedStrength` = `none` | `weak` | `medium` | `strong` | `strongest`
- `Priority`（＝該圖交付的建置階段，對齊 4.3／10.4）= `P0` | `P1` | `P2` | `P3`
- `Severity` = `low` | `medium` | `high`（質詰閘門用；低風險跳過盤問）

> **`Phase` 與 `Stage` 是同一回事**：`Stage` 只是 `Phase` 在路由器規則／StageGuide 檔路徑裡的別名，一對一對映，不另立第二套狀態機。
>
> **`lastUserIntent`（自由文字）只留作脈絡**；餵給路由器做決定性匹配的是 `intentCategory`（上面那個固定清單），不是這段自由文字。把自由文字分類成 `intentCategory` 由 LLM 感知層做（見 8.3）。
>
> **`SessionState` 持久化在卷宗的 `.design/session.json`**，每輪還原。它是給機器的結構化狀態（`phase`／三軸 `maturity`／`intentCategory`…），與給人看的文字敘述 `intent.md` 分開存：卷宗對人是真相源，`session.json` 對機器是狀態。

**互動層手勢 schema（`AnchoredGesture`，幾何對位後、交給 LLM 判讀，見 6.4–6.5）：**

```
AnchoredGesture {
  kind:        "connect" | "label" | "group" | "delete" | "style"
  from?:       nodeId          // connect：邊的起點框
  to?:         nodeId          // connect：邊的終點框
  target?:     nodeId | edgeId // label/delete：作用對象
  text?:       string          // label：標籤或新名（已過清洗通道）
  members?:    nodeId[]        // group：被圈起來的框
  name?:       string          // group：subgraph 名稱
  property?:   "theme" | "direction" | "nodeSpacing"  // style：語意級版面屬性（ADR-11）
  value?:      string          // style：屬性值（主題名／LR·TB·RL·BT／間距）
  confidence:  float           // 幾何對位的把握；低於門檻 → 先問使用者再動手
}
```

> **2026-07-04 增補**：`SessionState.challengeConsent`（本場質詰概括同意）見 ADR-10；`style` 手勢（語意級版面指令）見 ADR-11。權威 schema 檔在 `src/jarvis/schemas/`（對照表見 spec/README）。

## 8.2 卷宗持久化結構（ER 圖）

存進檔案系統的卷宗實體與關係：

```mermaid
erDiagram
  DOSSIER ||--|| INTENT_MD : has
  DOSSIER ||--o| ARCHITECTURE_MD : has
  DOSSIER ||--o{ DIAGRAM : contains
  DOSSIER ||--|| README_INDEX : autoGenerates
  INTENT_MD ||--o{ CARD : sediments
  ARCHITECTURE_MD ||--o{ DECISION : records
  ARCHITECTURE_MD ||--o{ OPEN_CHALLENGE : honestlyLists

  DIAGRAM {
    string id
    string mermaidType
    string fidelity
    string approxNote
    string file
  }
  CARD {
    string type
    string status
    string unresolvedFields
  }
  DECISION {
    string title
    string tradeoff
  }
  OPEN_CHALLENGE {
    string angle
    int unansweredCount
  }
```

實體落地為檔案（卷宗佈局）：

```
<工作區或指定資料夾>/
├── intent.md          # 意圖半結論：誰/痛點/流程/價值；三類卡片沉澱
├── architecture.md    # 架構半決定與取捨；含未回應質詰、待釐清
├── diagrams/
│   ├── 00-bridge.mmd          # 開場橋接圖（P0 唯一保證產出）
│   ├── journey.mmd
│   ├── high-level-arch.mmd
│   └── ...                    # 一張圖一個小檔
├── README.md          # 自動生成的索引
└── .design/
    └── session.json   # 跨輪會談狀態（phase / 三軸 maturity / intentCategory…），供下一輪還原
```

## 8.3 選圖路由器契約（兩層：LLM 感知 ＋ 決定性映射）

選圖分兩層，誠實地把「感知」與「映射」拆開：

1. **感知層（LLM，每輪做）**：從對談＋卷宗讀出結構化訊號——`phase`、三軸 `maturity`（各 0..1）、以及從固定清單挑一個 `intentCategory`。這層是 LLM 的工作（它擅長理解自然語言）。
2. **映射層（決定性路由器，LLM 之外）**：拿**已經結構化**的訊號，用規則表算出剛好一張主圖。這層才是「規則寫死、結果穩定、能用自動測試一條條驗對錯」的部分（即決定性、可單元測試、可證偽）——驗的是「結構化訊號 → 圖」這個對應，跟你打的字長什麼樣無關。

> 這解掉一個常見誤解：路由器**不**直接讀自由文字 `lastUserIntent`；它讀的是感知層吐出的 `intentCategory`（列舉值）。所以「LLM 之外、決定性」名副其實——指的是**映射這一層**；自然語言的理解仍是 LLM 做。

- **輸入**：`(phase, axisMaturity, intentCategory)`，皆為結構化值。
- **規則**：`RouterRule[]`，依序匹配、命中即回。
- **輸出**：`{ primary: CatalogEntry, alternatives: CatalogEntry[0..2] }`——**剛好一張主圖**。
- **鐵律**：LLM 的「說話層」只會拿到 `primary` ＋ ≤2 替代，**永不看到完整圖目錄（共 23 張，見 8.7）**。

`RouterRule.when` 的型別 `Condition`：

```
Condition {
  phase:           Phase                          // 必比
  intentCategory?: IntentCategory[]               // 命中其一即可；省略 = 不限
  maturityGate?:   { axis, gte: float }[]         // 可選：某軸成熟度門檻（預設門檻 0.7）
}
```

**規則表範例**（真實可測：給定左欄結構化訊號，斷言右欄主圖）：

| when（phase ／ intentCategory ／ 門檻） | primary | alternatives |
|---|---|---|
| `intent_open` | `bridge` | — |
| `intent_clarify` ／ `user_flow` | `journey` | `impact-map`, `use-case` |
| `intent_clarify` ／ `who_or_pain` | `impact-map` | `use-case`, `journey` |
| `capability_split` ／ `capability` | `story-map` | `capability-map` |
| `arch_design` ／ `structure` | `high-level-arch` | `c4-container` |
| `arch_design` ／ `interaction` | `sequence` | `data-flow`, `request-flow` |
| `arch_design` ／ `data` | `er` | `data-flow` |
| `arch_design` ／ `lifecycle` | `state` | — |
| `arch_design` ／ `dependency` | `dependency` | `component` |
| `ops` ／ `ops_concern` | `deployment` | `scalability`, `ha` |

> **成熟度誰算**：`maturity` 由感知層（LLM）每輪估出 0..1；「夠不夠成熟」用**決定性門檻**（預設 0.7，可設定）判斷，決定意圖迴圈是否續問、是否推進 `phase`。門檻判斷不靠 LLM。完整圖清單見 8.7。

### 兩層怎麼接力（含範例）

**兩層之間傳的是什麼**：感知層每回合產出一個**結構化訊號物件**——就是 `SessionState` 裡的 `phase`／`axisMaturity`／`intentCategory` 那幾個欄位，經 schema 驗證後也存進 `session.json`。映射層就是一個純函式 `route(訊號) → {primary, alternatives}`，做兩步：①照順序拿每條 `RouterRule.when` 去比對那三個欄位，命中就停；②用命中規則的 id 去圖目錄（8.7）查出整列資料回傳。全程不碰 LLM、不碰自由文字。

**一個具體例子**（沿用「鄰里工具共享 app」）：使用者剛說「我想把使用者、物品、預約這些資料存起來」。

① **感知層（LLM）讀完這回合，吐出訊號物件**（通過 schema 驗證後寫進 `session.json`）：

```json
{
  "phase": "arch_design",
  "axisMaturity": { "problemAndAudience": 0.9, "userFlow": 0.8, "businessValue": 0.7 },
  "intentCategory": "data"
}
```

② **映射層（路由器）拿這個物件，照順序比對規則表**（就是上面那張）：

- `intent_open`？階段不符 → 跳過。
- `arch_design`＋`structure`？階段符，但意圖類別是 `data` 不是 `structure` → 跳過。
- `arch_design`＋`interaction`？意圖類別不符 → 跳過。
- **`arch_design`＋`data`？階段符、`data` 也在清單裡 → 命中！** 取 `primary = er`、`alternatives = ["data-flow"]`。

（這條規則沒設成熟度門檻，所以 `axisMaturity` 此處用不到；門檻只在「要不要續問、要不要推進階段」那種規則才比對。）

③ **用命中的 id 去圖目錄（8.7）查整列，組成輸出**：

```json
{
  "primary":      { "id": "er", "mermaidType": "erDiagram", "fidelity": "native", "seed": "medium" },
  "alternatives": [ { "id": "data-flow", "mermaidType": "flowchart", "fidelity": "native" } ]
}
```

④ **只有這一張（加 2 張備案）交給 LLM 的「說話層」去描述與渲染**，使用者於是看到一張 ER 圖被端上來；其餘 22 張全程不出現。

> 為什麼這樣可測：步驟 ②③ 是純函式，同一個訊號物件永遠得到同一個輸出。所以能寫單元測試——「輸入 `{phase: arch_design, intentCategory: data}` → 斷言 `primary == er`」，完全不需要跑 LLM。

## 8.4 提問引導機制：StageGuide（取代舊「題庫鎖死」，見 ADR-9）

反問改為**目標導向引導生成（goal-conditioned）**：題庫不再是 LLM 唯一能說的話，而是降為**參考與保底**；真正的韁繩是每階段的 `goal`／`notGoals`。

每個階段／軸有一份**版本化 StageGuide**：

```
stage-guides/<half>/<stage-or-axis>/<version>.json
{
  "stageId": "...",
  "goal":        "這階段要釐清/達成什麼",
  "notGoals":   ["別太早跳技術/實作", "別問誘導性問題", "別一次問一堆", "別在問句丟術語"],
  "referenceQuestions": ["範例問句1", "範例問句2"],   // few-shot 啟發，非封閉集
  "hardRails":  ["每輪單一問", "白話不丟術語", "不列>3圖名", "不要使用者按名稱選圖"],
  "fallback":   "LLM 失敗/低信心 → 退回 referenceQuestions 最近一條"
}
```

- LLM 依 `StageGuide ＋ 對談狀態`**自行成題**：只要服務 `goal`、不踩 `notGoals`、守 `hardRails`。
- **題庫（`referenceQuestions`）既是啟發與口吻範本，也是 fail-closed 的保底**，不是封閉菜單。
- StageGuide **版本化**，可演進、可審核；可審核性靠「審 goal／notGoals，並抽查實際問句」（一致性檢查 subagent，ADR-8）。
- **選圖不在此機制內**：仍由 LLM 之外的決定性路由器決定（見 8.3／ADR-1）。
- 架構半的質詰問句同樣採目標導向生成，但仍受盤問閘門（ADR-5）管控嚴重度與節奏。

**P0 必備的具體範例（`intent_open` 的 StageGuide，可直接照填）：**

```json
{
  "stageId": "intent_open",
  "goal": "用一句白話邀請，讓使用者說出『他想做什麼、為誰、解決什麼痛』，足以畫出開場橋接圖。",
  "notGoals": [
    "別問技術/實作（資料庫、框架、語言）",
    "別問誘導性問題（別替使用者把答案講完）",
    "別一次問一堆",
    "別在問句裡丟術語"
  ],
  "referenceQuestions": [
    "用你自己的話跟我說，你想做什麼？",
    "這主要是想解決誰、什麼困擾？",
    "現在他們是怎麼將就著處理這件事的？"
  ],
  "hardRails": ["每輪只問一個問題", "先覆述再問", "白話不丟術語", "不列>3圖名", "不要使用者按名稱選圖"],
  "fallback": "若 LLM 生成失敗或低信心，改用 referenceQuestions 的第一條"
}
```

> 三軸（problemAndAudience／userFlow／businessValue）各自還可有一份 axis 層 StageGuide；`intent_open` 先用上面這份 stage 層即可走通 P0。問句內容本身就是產品體驗核心（見 R-5），上線前建議由產品負責人過目口吻。

## 8.5 清洗通道（安全）

- 所有不可信文字（使用者貼入、手寫辨識、口述）必須先過**唯一受認可的清洗通道**再餵 LLM，擋 prompt injection。
- 所有新增的 LLM 通道（質詰引擎、種子確認對話、互動層意圖判讀）都**必須穿過**它（P3 接齊）。

## 8.6 護欄與紀律（fail-closed 等）

完整 15 條護欄見第 10 章（10.2 不變式）。跨切面要點：

- **fail-closed**：缺資料標「待釐清」／畫 `unknown`；LLM 失敗誠實回退參考題庫（StageGuide 的 fallback），不偽裝正常。
- **對既有檔案唯讀**（除明確要寫的 `.mmd`／`.md`）。
- **誠實近似**：近似圖在卷宗的說明文字用一句安靜括號註記，不蓋圖上、不堆免責牆。
- **切換靠感覺、不靠宣告**：不喊「進入架構模式」（交棒樞紐問「要不要開始把系統畫出來?」是邀請、不是宣告模式，見不變式 11）。

## 8.7 圖目錄（圖的權威清單，共 23 張）

這是「圖目錄」資料的權威內容；路由器映射層讀的就是它（schema＝8.1 的 `CatalogEntry`）。

> 欄位對應 8.1 的 enum：**種子** 最強／強／中／弱／無 = `strongest`／`strong`／`medium`／`weak`／`none`（標「無＊」＝該圖純靠對談，即使有程式碼也無種子）；**呈現法** 若寫 `a/b`，表示主用 a、可替代 b（`CatalogEntry.mermaidType` 存主用值 a）；**建置階段** 對齊第 4.3／10.4 的 P0–P5。

| id | 名稱 | half | 主 phase | 呈現法 | 忠實度 | 種子 | 建置階段 |
|---|---|---|---|---|---|---|---|
| `bridge` | 開場橋接圖 | intent | intent_open | flowchart | 近似 | 無 | **P0** |
| `journey` | 使用者旅程圖 | intent | intent_clarify | journey | native | 無 | P1 |
| `impact-map` | 影響地圖 | intent | intent_clarify | flowchart/mindmap | 近似 | 無 | P1 |
| `use-case` | 使用案例圖 | intent | intent_clarify | flowchart | 近似 | 無 | P1 |
| `story-map` | 使用者故事地圖 | intent | capability_split | table/flowchart | 近似 | 無 | P1 |
| `value-stream` | 價值流圖 | intent | capability_split | flowchart | 近似 | 無 | P1 |
| `capability-map` | 業務能力地圖 | intent | capability_split | mindmap | 近似 | 無 | P1 |
| `high-level-arch` | 架構總覽 | architecture | arch_design | flowchart | native | 強 | P2 |
| `sequence` | 時序圖 | architecture | arch_design | sequenceDiagram | native | 中 | P2 |
| `data-flow` | 資料流圖 | architecture | arch_design | flowchart | native | 中 | P2 |
| `er` | ER 圖 | architecture | arch_design | erDiagram | native | 中 | P2 |
| `state` | 狀態機圖 | architecture | arch_design | stateDiagram-v2 | native | 弱 | P2 |
| `component` | 元件圖 | architecture | arch_design | flowchart/classDiagram | native | 強 | P2 |
| `dependency` | 依賴圖 | architecture | arch_design | flowchart | native | 最強 | P2 |
| `request-flow` | 請求/事件流圖 | architecture | arch_design | flowchart | native | 中 | P2 |
| `c4-container` | C4 容器圖（C2） | architecture | arch_drilldown | flowchart | 近似 | 強 | P3 |
| `c4-context` | C4 系統脈絡圖（C1） | architecture | arch_drilldown | flowchart | 近似 | 無 | P3 |
| `c4-component` | C4 元件圖（C3） | architecture | arch_drilldown | flowchart | 近似 | 強 | P3 |
| `c4-code` | C4 程式碼圖（C4） | architecture | arch_drilldown | classDiagram | native | 中 | P3 |
| `deployment` | 部署圖 | architecture | ops | flowchart | 近似 | 無＊ | P3 |
| `network` | 網路拓撲圖 | architecture | ops | flowchart | 近似 | 無＊ | P3 |
| `ha` | 高可用圖 | architecture | ops | flowchart | 近似 | 無＊ | P3 |
| `scalability` | 擴展性圖 | architecture | ops | flowchart | 近似 | 無＊ | P3 |

**每張近似圖都要附一句 `approxNote`（必填；漏了就視為沒通過驗收，見 ADR-3）。以下是各圖該填的內容：**

- `bridge`：無原生橋接圖型別，以 4 欄 flowchart 近似
- `impact-map`：Mermaid 無原生 Impact Map 型別
- `use-case`：Mermaid 無原生 Use Case 型別
- `story-map`：無原生 Story Map 型別，以表格近似
- `value-stream`：無原生 Value Stream 型別
- `capability-map`：無原生 Capability Map 型別，以 mindmap 近似
- `c4-container`／`c4-context`／`c4-component`：Mermaid 無原生 C4，以 flowchart 近似
- `deployment`／`network`／`ha`／`scalability`：Mermaid 無對應原生型別，以 flowchart 分群近似

（原生圖不需要填 `approxNote`；只有 `journey` 例外——它雖是原生型別，仍要補一句說明它只有單一情緒軸。）

**Mermaid 原生就能忠實畫出來的，只有這 6 種**：`sequenceDiagram`、`erDiagram`、`stateDiagram-v2`、`classDiagram`、`journey`、`flowchart`。其中 `journey` 比較特別：它雖然是原生型別，但 Mermaid 的版本只有一條「情緒高低」的軸，比真正的使用者旅程圖少了一些維度；所以它仍算原生，只是畫出來後要在說明文字補一句，提醒讀者它只呈現了單一情緒軸。

`flowchart` 有雙重身分，要講清楚：當使用者**本來要的就是流程／結構這類盒線圖**時，它算原生（例如架構總覽、資料流、元件、依賴、請求流）；當它**頂替沒有原生型別的圖**時，就算近似（例如 C4 的 C1–C3、影響地圖、使用案例、故事地圖、部署等；其中 `c4-code` 用的是 `classDiagram`，所以算原生）。`mindmap` 與 `table` 則一律當成近似的呈現法。凡是標為近似的圖，都必須附上面那段 `approxNote`；要是漏了這句註記，這張圖就視為沒有通過驗收（見 ADR-3）。

## 8.8 資料模型怎麼落地、怎麼確保

白話：上面那些 class 圖與 schema **不是「請 LLM 記在腦子裡」**，而是**存成檔案、由程式在邊界驗證**。三件事釘清楚。

**（1）持久的家＝檔案，不是 LLM 的 context。**
給人看的內容存成 `intent.md`／`architecture.md`／`diagrams/*.mmd`；給機器的結構化狀態（`SessionState`：`phase`、三軸 `maturity`、`intentCategory`、卡片…）存成 `.design/session.json`。LLM 的 context 只在「單一回合內」暫時持有這些；回合一結束就以檔案為準，下一回合重新讀回來還原。所以跨回合靠的是檔案，不是「LLM 還記得」。

**（2）LLM 產出的狀態，走 schema 驗證的結構化輸出，不合格就 fail-closed。**
感知層那些欄位（`phase`／`maturity`／`intentCategory`）、三類卡片、質詰等，都由 LLM 以**受 schema 約束的結構化輸出**產生（structured output／tool-call：填一張規定格式的表），而且**先驗證再寫檔**。值不在列舉內、缺必填欄位、型別不符，就拒絕並重試；仍不行就退回保底（標「待釐清」，或用 StageGuide 的 fallback），絕不把不合格的狀態當正常寫進去。這就是「class 圖是被驗證執行的契約，不是請 LLM 自律」的意思。

**（3）決定性元件以真實腳本，在讀寫邊界驗證。**
路由器、`session.json` 讀寫、StageGuide 載入、圖目錄查詢這些「LLM 之外」的部分，是**真正的腳本**（skill 可呼叫的程式碼，不是用 prompt 假裝）。它們在每個讀寫邊界對著 8.1 的 schema 驗證：路由器只接受合法的 `phase`／`intentCategory` 列舉值、只輸出圖目錄裡存在的 id；寫 `session.json` 前先驗證整個物件。任何一關不過就 fail-closed。

> 一句話：**持久靠檔案、LLM 產出靠 schema 驗證、決定性元件靠程式驗證**——三道關卡確保「實際存放」真的長成 8.1／8.2 畫的樣子，而不是只停在紙上。
