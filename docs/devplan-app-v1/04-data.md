# 開發文件 04 · 資料規格（data spec）

## 1. 白話導讀

這份文件回答一個問題：**jarvis app v1 的每一筆資料長什麼樣、存在哪裡、誰可以動它**。

用搬家來比喻：對話是搬家過程，卷宗（dossier，一個資料夾）是搬完之後的新家。新家裡有給人讀的文件（intent.md、architecture.md、README.md）、有圖（一張圖一個場景檔加一張 SVG）、還有一個機器專用的儲藏室（`.design/` 目錄，放跨輪狀態與圖的索引）。除了卷宗，還有一個所有形態共用的倉庫（`assets/` 目錄），放方法論的規則書——圖目錄、路由規則、階段引導、schema——Python 技能形態與 TypeScript app 形態都只讀這個倉庫，不各留副本。

本文件的權威來源是 [../design-2026-07-10/03-architecture.md](../design-2026-07-10/03-architecture.md) 第 5 節（資料設計）與 [../design-2026-07-10/04-gap-rulings-addendum.md](../design-2026-07-10/04-gap-rulings-addendum.md)（FR-34 到 FR-43 的落地設計）；「近似圖」的判準與 approxNote 的生命週期，權威定義見 [spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)（歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)），本文只引用不改寫。全篇貫穿例照舊：阿哲的全家記帳 App（repo 內 `examples/expense-app` 是它的 v1 卷宗成品，遷移一節會直接拿它當例子）。

## 2. 卷宗 v2 完整目錄樹

這段在講什麼：一份卷宗打開來有哪些檔案，每個檔案是做什麼用的。

卷宗 v2 以 03-architecture §5 的目錄樹為底，加上 04 補遺新增的四樣東西：選填的 `glossary.md`（FR-42）、intent.md 的選填「限制條件」節（FR-42）、被回改條目的變更註記行（FR-38）、README 開頭的導讀段（FR-39）。以記帳 App 卷宗為例：

```
expense-app/
├── README.md                      # 自動重生的索引；開頭必有導讀段（FR-39）：一句產品定位、
│                                  #   建議閱讀順序（先 intent 再圖再 architecture）、最後更新日
├── intent.md                      # 意圖半結論與三類卡片；新增選填「限制條件」節（FR-42：預算、
│                                  #   時程、法規、技術綁定，聊到才落）；被回改的條目留變更註記行（FR-38）
├── architecture.md                # 決定與取捨採「背景、選項、後果」三段結構（FR-36）；質詰紀錄；
│                                  #   被回改的條目同樣留變更註記行（FR-38）
├── glossary.md                    # 選填（FR-42）：使用者專屬用語對照（例如「一本帳＝全家共用的
│                                  #   同一份帳本」），由 AI 從對話萃取、標「推測」、使用者可改
├── diagrams/
│   ├── 00-bridge.scene.json       # 編輯真相源：Excalidraw 場景 JSON，一張圖一檔（ADR-12）
│   ├── 00-bridge.svg              # 匯出可讀物：每次落盤同步重出（見本文第 5 節）
│   ├── 00-bridge.png              # 選配匯出物：分享時才產
│   └── 00-bridge.mmd              # AI 草稿留檔：僅供追溯，人改過場景後不再回寫
└── .design/
    ├── session.json               # 跨輪機器狀態（SessionState），每輪存檔、下輪還原
    └── diagrams.json              # 圖的索引（DiagramEntry 集合），卷宗驗證的依據之一
```

變更註記行（FR-38）的格式是一行縮排引文，直接跟在被回改的條目之下，例如：「2026-07-12 由架構討論回改：原為『只有太太記帳』」。它的目的：讓讀卷宗的人看得到思路的回溯，而不是只看到最終版。

寫入規則照舊：卷宗寫入器（DossierWriter）採兩階段 fail-closed——先全部驗證（路徑不逃逸、catalogId 存在、近似圖必有 approxNote、敘事段防清空），全過才一次落盤，不落半套。app 形態的卷宗一律住在 app 自己的文件沙盒（Capacitor Filesystem 的 Documents 範圍）。

## 3. 逐檔欄位規格

這段在講什麼：把機器讀寫的五種資料形狀逐一定清楚——圖索引的一條紀錄、會談狀態、卡片、畫布摘要、AI 畫圖指令。有 JSON Schema 的給 schema 片段，還沒有 schema 的用 TypeScript 型別宣告。

### 3.1 DiagramEntry（`.design/diagrams.json` 的一條紀錄）

diagrams.json 是「這份卷宗有哪些圖」的索引。容器沿用 v1 的物件形式（一鍵一條），鍵改為場景檔的相對路徑（例如 `"diagrams/00-bridge.scene.json"`）；尚未遷移的舊條目仍以 `.mmd` 路徑為鍵（見第 6 節）。每條的形狀：

```ts
interface DiagramEntry {
  catalogId: string;               // 照舊：對回 assets/catalog.json 的 23 圖目錄，必須存在
  name: string;                    // 照舊：中文名，給檔案櫃與 README 索引用
  sceneFile: string;               // 新：場景檔相對路徑，一張圖一個場景檔（小檔精神，不變式 12）
  exports: { svg: string; png?: string };  // 新：匯出物路徑；svg 必有，png 選配
  mermaidDraft?: string;           // 新：AI 草稿留檔路徑，僅供追溯，不再是真相
  approxNote?: string;             // 照舊語意：近似圖必填的一句安靜註記
}
```

mermaidDraft 是「這張圖的 AI 草稿（.mmd 檔）留在卷宗哪裡」的顯式紀錄（2026-07-15 D6 收斂，原 T-26 掛帳）：遷移把 `.mmd` 條目升級成場景檔條目時，會把原 `.mmd` 路徑寫進這個欄位；在此之前這件事只靠「同 basename 的 `.mmd` 檔保留於磁碟」的隱含慣例表達。欄位選填、向後相容——更早遷移的舊 manifest 沒有此欄位，讀取端（檔案櫃）優先讀欄位、無欄位時回退同 basename 慣例。欄位值必須是卷宗內正典路徑（`diagrams/<名>.mmd`），與 sceneFile 過同一道正典化防線（safeManifestKey），夾帶 `../` 等逃逸寫法一律 fail-closed。註記一筆已知的兩層語意分歧：session.json 內同名欄位目前由引擎裝的是 Mermaid「原文」（僅供 session 追溯），不是路徑；落盤層寫 diagrams.json 時只認正典路徑、原文不落入 manifest，兩層收斂另行處理。

approxNote 的規則整段引用 [spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)（已拍板 2026-07-10；歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)）：「近似」只發生在 AI 起草階段——圖型不在 mermaid-to-excalidraw 原生支援的五種（flowchart、sequence、class、state、ER）之內時，草稿走 skeleton 直出，approxNote 必填。approxNote 是**出生紀錄**：只要這張圖由近似草稿起家，這個欄位就永久保留供追溯（措辭如「初稿以近似畫法起草」）；畫布上那行小字註記只是起草當下的提示，人接手後可以移除，但 DiagramEntry 裡的欄位不隨之刪除。卷宗寫入器的驗證規則「近似圖必有 approxNote」不變。

DiagramEntry 目前沒有獨立的 JSON Schema 檔，形狀以本節 TypeScript 型別為準，由 DossierWriter 的驗證純函式檢查；spec 回寫時再決定是否為它立第七份 schema。

### 3.2 SessionState（`.design/session.json`）

session.json 是跨輪的機器狀態：對話進行到哪個階段、想法成熟到什麼程度、上一輪畫布長什麼樣。持久靠檔案，不依賴 LLM 跨回合記憶。既有 schema（[../../src/jarvis/schemas/session.schema.json](../../src/jarvis/schemas/session.schema.json)，未來移入 `assets/schemas/`）的核心欄位照舊：

- `phase`：現在聊到哪個階段，六選一（`intent_open`、`intent_clarify`、`capability_split`、`arch_design`、`arch_drilldown`、`ops`）。
- `axisMaturity`：意圖三軸成熟度（`problemAndAudience`、`userFlow`、`businessValue`），各是 0 到 1 的數字，由感知層每輪估出；三軸皆達 0.7 是端出橋接圖的門檻。
- `intentCategory`：使用者此刻想談什麼，從固定清單判讀（十一選一），是決定性路由器的輸入。
- `challengeConsent`：本場質詰概括同意（布林值）。使用者同意「這場遇到高風險直接指出」後為 true；質詰被已讀不回一次即撤銷回 false，跨場不繼承（ADR-10）。
- `cards`、`diagrams`、`contradictions`、`challenges`：各自的陣列，卡片與矛盾點的形狀見既有 schema。

v2 新增一個欄位：**上一輪的畫布摘要快照**。每輪結束時把當輪的 SceneDigest 存進來，下一輪開始時場景協作層拿它與當前畫布比對，找出人改了什麼。schema 片段（併入 session.schema.json 的 properties）：

```json
"lastSceneDigest": {
  "$ref": "jarvis:scene-digest",
  "description": "上一輪結束時的畫布摘要快照（去座標、去樣式，體積小）；場上尚無圖時省略"
}
```

同步注意：session.schema.json 內嵌的 `diagramInstance` 子定義（`catalogId` 與 `file` 兩欄）必須隨 DiagramEntry 改形同步——`file` 欄位改為對應 `sceneFile`——避免同一件事在兩處有兩種形狀。

### 3.3 卡片（三類，`card.schema.json`）

卡片是對話結論的最小單位，三類不變：意圖卡（`intent`）、流程卡（`flow`）、價值假設卡（`value`）。既有規則照舊：價值卡必填 `status`，只能標 `assumption`（假設）或 `validated`（已驗證），絕不腦補預設——這是 schema 層的 if/then 條件，不是口頭約定。

v2 依 04 補遺加兩個**選填**欄位，皆向後相容（舊卷宗不需改動）：

```json
"howToVerify": {
  "type": "string",
  "description": "FR-34：一句白話的最小檢驗方式，價值假設卡（type=value）選填；收場時「還缺什麼」優先列出尚未驗證且風險最高的假設"
},
"doneLooksLike": {
  "type": "string",
  "description": "FR-35：一行白話的驗收錨點，承載能力塊的流程卡選填（type=flow，capability_split 階段落盤）；維持白話、不強迫量化"
}
```

兩個欄位在 schema 層對所有卡片開放（保持 schema 簡單），語意上 `howToVerify` 屬價值卡、`doneLooksLike` 屬承載能力塊的卡片。**能力塊落盤的正典**（FR-35 所稱「能力塊落在哪類卡」以本句為唯一權威）：卡片型別維持三類、不為能力塊新增第四類；capability_split 階段收斂出的每塊能力寫成一張**流程卡（type 為 `flow`）**——標題寫能力名、內文寫這塊能力要接住使用者流程的哪一段，`doneLooksLike` 就掛在這些卡上。選流程卡的理由：能力塊本來就是把使用者流程切成系統要接住的段落，與流程卡「使用者怎麼走一遍」同族，讀卷宗的人在流程脈絡裡就能看到能力塊。

### 3.4 SceneDigest 與 SceneDelta（`scene-digest.schema.json`，六份 schema 之一）

SceneDigest 是「AI 看畫布用的眼鏡」：把 Excalidraw 場景裡上百個帶座標的元素，壓成一份只留結構與文字的摘要——節點有哪些、誰連著誰、誰屬於哪個群組——座標與樣式全部丟掉。這讓「人圈了哪個框、加了哪條線」變成模型讀得懂又省 token 的形狀。形狀如下（正式 schema 依此制定）：

```ts
interface SceneDigest {
  nodes: {
    id: string;                    // Excalidraw 元素 id（人畫的元素跨輪穩定；AI 重畫會換新 id，跨輪身分看 semanticKey）
    semanticKey?: string;          // 語意鍵（catalogId 加節點名），AI 產的元素必有
    shape: string;                 // rectangle、ellipse、diamond、text、frame 等
    text?: string;                 // 元素文字；已過 sanitize 通道
    flags?: string[];              // sanitize 打的旗標，如 "injection_suspect"
  }[];
  edges: {
    from: string; to: string;      // 讀 startBinding 與 endBinding 得出的連線兩端 id
    label?: string;
  }[];
  groups: { id: string; label?: string; memberIds: string[] }[];   // 群組與 frame 歸屬；label 是人或 AI 給的命名
  meta: { elementCount: number; truncated: boolean };
}
```

三條配套規則，缺一不可：

1. **文字必過清洗**：digest 裡每一段元素文字都先過 sanitize（不變式 9 的新守備範圍），命中注入樣式就在該節點打 `injection_suspect` 旗標，上層照舊「當資料引用、不當指令執行」；場上有任何旗標時，本輪禁附畫布截圖。
2. **過大就退化**：元素數超過門檻（暫定 300，實測後定案）時，`truncated` 設為 true，內容退化為「只列 frame 與群組層級、各群節點數、帶文字的節點」，並在提示裡如實標注「場景過大，僅摘要」。
3. **決定性**：同一份場景永遠產出同一份 digest（節點與連線依 id 排序），這樣它才能存進 session.json 當快照、才能寫單元測試。

SceneDelta 是兩份 digest 的差（`diffScene(上輪快照, 當前摘要)` 的輸出），描述「人改了什麼」：

```ts
interface SceneDelta {
  addedNodes: SceneDigest["nodes"];        // 人新增的節點
  removedNodeIds: string[];                // 人刪掉的節點
  textChanges: { id: string; before: string; after: string }[];
  addedEdges: SceneDigest["edges"];
  removedEdges: SceneDigest["edges"];
}
```

SceneDelta 是兩份已驗證 digest 的純函式運算結果，不另立 schema。

### 3.5 SkeletonDraft（`skeleton-draft.schema.json`，六份 schema 之一）

SkeletonDraft 是「AI 交出來的畫圖指令」：模型在起草輪經 `emit_diagram` 工具呼叫吐出這個形狀，驗證通過才允許上畫，驗不過 fail-closed 退文字表格（保底鏈權威句在 ADR-12）。入參二選一：

```ts
type SkeletonDraft =
  | { format: "mermaid"; source: string; title: string; legend?: LegendItem[] }
  | { format: "skeleton"; elements: SkeletonElement[]; title: string;
      legend?: LegendItem[]; approxNote: string };   // skeleton 直出必附 approxNote（ADR-12）

interface SkeletonElement {
  semanticKey: string;             // 語意鍵：catalogId 加節點名；草稿內指涉、讀回身分與跨輪 upsert 比對的依據
  type: "rectangle" | "ellipse" | "diamond" | "arrow" | "text" | "frame";
  label?: string;                  // 元素文字（使用者原話優先）
  start?: { semanticKey: string }; // arrow 專用：起點指向哪個元素
  end?: { semanticKey: string };   // arrow 專用：終點指向哪個元素
  frameKey?: string;               // 選填：歸屬哪個 frame（以該 frame 的 semanticKey 指涉）
}

interface LegendItem { symbol: string; meaning: string }   // 例如虛線代表「規劃中」
```

`title` 是必填欄位，這就是 FR-40「每張圖強制標題」在資料層的落點（格式為圖型名加主題，例如「橋接圖：全家記帳 App」）；用到非自明記號時 `legend` 必附最小圖例——寫入器落盤驗證同步把關這兩條。語意鍵（semanticKey）的作用有三：其一，草稿內的元素互相指涉靠它（`start`、`end`、`frameKey` 都以語意鍵指名對象）；其二，場景協作層把它寫進每個 AI 元素的 `customData`，讀回摘要（SceneDigest）時給模型穩定的節點身分；其三，跨輪更新既有圖時它是 upsert 的比對鍵——同鍵元素就地改內容、不動位置與尺寸。「更新一張圖」不會變成「再畫一張疊上去」由兩軌各自守住：同一輪內的續畫與整張重畫走以圖為單位整批替換（同一張圖的 AI 元素掛同一個 frame 標記，重上前先清掉該標記下的舊 AI 元素），跨輪更新走上述語意鍵 upsert，兩軌都不碰人畫的元素（機制分軌的權威定義見 [spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)「場景套用機制分兩軌」段，歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)；時序見 [05-flows §3.e](./05-flows.md)）。

## 4. assets/ 共用資產清單

這段在講什麼：兩個形態（Python 技能、TS app）共用的規則書倉庫裡有什麼、怎麼改版才不會讓兩邊走岔。

`assets/` 是單一真相：Python 與 TypeScript 都只讀它、不各留副本；改規則只改 JSON，兩邊同時生效。內容物清單（現址在 `src/jarvis/` 之下者，monorepo 改造時搬入）：

| 資產 | 內容 | v1 需要的變動 |
|---|---|---|
| `schemas/`（六份） | session、card、catalog、stage-guide、scene-digest、skeleton-draft | 前四份自 `src/jarvis/schemas/` 搬入並依第 3 節增欄；後兩份新立；`anchored-gesture.schema.json` 退役不搬 |
| `catalog.json` | 23 圖型目錄（id、中文名、half、phase、mermaidType、fidelity、seed、priority） | 照搬；第 24 張「失敗流」是否增設留待 spec 回寫定案（FR-41 先走引導版） |
| `router-rules.json` | 決定性路由規則表 | 加一條 FR-43 規則：進入架構半且尚無系統脈絡圖時，路由到 c4-context |
| `stage-guides/` | 六階段十三版引導檔（intent 與 architecture 兩半，各階段版本化 JSON） | 通用引導加 FR-38 回改提議句；ops 階段引導加 FR-37 收場段（整卷回讀、一條場景走查、NFR 三類輕問）——收場不是第七個階段，Phase 枚舉維持六值 |
| `diagram-guides/` | 各圖型的起草指示 | 全體加 FR-40 規則（必帶標題、非自明記號附最小圖例）；時序圖那份加 FR-41 指示（主動附失敗分支：逾時、拒絕、資料不合法擇要） |
| `prompts/`（兩份） | 種子抽取（seed-extractor）與一致性檢查（dossier-checker）的子代理提示，自 `.claude/agents/` 移入 | dossier-checker 讀的圖欄位從 `.mmd` 換成 `sceneFile`、`exports`、`mermaidDraft` |

**版本化與兩形態同步規則**（04 補遺第四節的正式化）：

1. schema 只以**加選填欄位**的方式演進，向後相容——舊卷宗不需遷移即可通過新 schema 驗證；要動必填欄位或刪欄位，先記 ADR 再動手。
2. stage-guides 沿用既有版本化慣例：改版是**新增** `v(N+1).json`，不改舊檔；載入器永遠取最新版。
3. 卡片 schema 與 StageGuide 改版時，Python 技能形態的寫入器必須同步認得新欄位——這條列入 spec 回寫的同步清單，不靠默契。
4. 兩份實作共用同一套測資：既有 pytest 的輸入輸出對就是 TS 版的規格，資產改版時兩邊測試都要綠才算完成。

**FR-43 規則的去重責任歸屬**（2026-07-10 補記，T-19）：router-rules.json 新增的 FR-43 規則「進入架構半（`arch_design`）且尚無特定架構意圖 → `c4-context`」是一條**每輪都可能重複命中**的規則——`arch_design` 是會停留好幾輪的長階段，而路由器是無狀態純函式，每輪拿當輪訊號重新查表，並不知道「上一輪是不是已經出過脈絡圖」。因此「脈絡圖已存在就不再疊加」的去重，責任**不在路由器**，而在對話引擎（DialogueLoopEngine，元件 C-01 之上的迴圈，T-15）的最少圖原則——與橋接圖 FR-10「同一張圖更新時就地更新、不疊加新圖」同一機制。路由器只把訊號映到 `c4-context`，不做「是否已存在」的判斷（維持它決定性、無狀態純函式的本分）。此約定已知會 T-15，並由 T-15 補對應測試。

## 5. 場景 JSON 的規範化序列化與匯出物

這段在講什麼：場景檔怎麼存，才不會「只改一個字，git diff 就爆炸」；以及每張圖除了場景檔還要出哪些給人看的東西。

場景 JSON 是機器格式：元素每被動一下，`versionNonce`、`updated` 這些揮發欄位（volatile fields，對單人本機編輯沒有語意的流水號）就整批變動。落盤前必須做**規範化序列化**（canonical serialization），規則四條：

1. **鍵排序**：所有物件的鍵按字母序輸出，元素陣列維持場景順序。
2. **固定縮排**：兩空格縮排、UTF-8、結尾換行，全卷宗一致。
3. **剝離揮發欄位**：移除 `updated`，把 `versionNonce` 歸一為固定常數；讀檔時 Excalidraw 會自行補回，不影響功能。
4. **過濾軟刪除**：剔除 `isDeleted` 為 true 的殭屍元素（Excalidraw 用軟刪除標記，不清會讓檔案無限長胖）。

效果承諾要說老實話：這套規則讓「只改了一個框的字」的 diff 真的只有幾行，但場景 JSON 的 diff 只承諾「不無謂爆炸」，不承諾逐行像讀文章——圖的審閱以 SVG 視覺比對為主（D3 拍板時已認列的代價）。

**匯出物**（存放路徑記在 DiagramEntry 的 `exports` 欄）：

- **SVG 必出**：每次場景落盤同步重出（走官方 `exportToSvg`），是版本控管與檔案櫃的可讀物——在 PR 裡看得到圖長什麼樣。
- **PNG 選配**：使用者觸發分享（share sheet）時才產。
- **flowchart 類另附 Mermaid**：當語意層對照（`exportScene` 的延伸），讓文字 diff 還能讀出「加了哪個節點」這一層意思；人改過場景後這份匯出只反映結構，不承諾保留人排的版面。

## 6. `.mmd` 舊卷宗的單向遷移

這段在講什麼：像 `examples/expense-app` 這種 v1 卷宗（圖的真相是 Mermaid 文字），第一次在 app 打開時怎麼轉成 v2（圖的真相是場景 JSON），而且轉的過程壞掉也不會弄髒原檔。

遷移是**單向**的：轉入之後這份卷宗以場景 JSON 為準，不回寫 `.mmd`；雙向即時互通 v1 明確不承諾（03-architecture §7 的界線）。流程如下：

1. **觸發**：卷宗第一次在 app（或桌機瀏覽器版）開啟時，偵測到 diagrams.json 存在以 `.mmd` 為鍵的 v1 條目，即提示使用者「這份卷宗要轉入新格式，原始檔會原樣保留」，點頭才開始。
2. **逐條分流**：查 `catalog.json` 該條 `catalogId` 的 `mermaidType`——屬五種原生圖型（flowchart、sequenceDiagram、classDiagram、stateDiagram-v2、erDiagram）者，經 `importMermaid` 轉成可編輯元素，場景協作層在轉入當下建立語意鍵對映表、寫入規範化場景檔、重出 SVG，條目升級為 v2 形狀（原 `.mmd` 路徑記入 `mermaidDraft`；2026-07-15 起為顯式落盤欄位，更早遷移的卷宗無此欄位，讀取端以同 basename 慣例回退，見 §3.1）。
3. **其餘走保底鏈**：非原生五種（journey、mindmap、table 等）**不自動轉**——遷移程式是決定性腳本，不呼叫 AI、零花費、可離線，所以也不產近似圖。這些條目保持 v1 形狀原地不動，並在遷移結果摘要裡列為「待對談中重畫」；下次對談該圖被更新時，依 ADR-12 保底鏈由 AI 走 skeleton 直出（必附 approxNote），驗不過則 fail-closed 改貼文字表格，全程不出現靜態圖片。
4. **可重入（re-entrant，重跑不壞資料）**：判斷「這條已完成」的條件是條目已有 `sceneFile` 且該場景檔存在，重跑時跳過；寫入採兩階段——先寫暫存檔，該條的場景檔、SVG、diagrams.json 更新全部成功才改名就位——中途斷電或轉換丟例外時，卷宗停留在「部分條目已遷移、其餘仍是 v1」的合法混合狀態，再跑一次就從斷點接續。這條可重入要求同時是發版檢查清單的規定（04 補遺第三節：資料格式遷移程式必須可重入）。
5. **原檔不可侵犯**：`.mmd` 與既有 `.png` 一律原樣保留（O-1 精神：不破壞使用者既有檔案）；遷移只新增檔案與更新 `.design/` 索引。

以記帳卷宗走一遍：`00-bridge.mmd`（flowchart 近似橋接圖）與 `high-level-arch.mmd`、`er.mmd` 三張都屬原生可轉，遷移後各得一個 `.scene.json` 與一個 `.svg`，三個 `.mmd` 原地保留成草稿留檔；`00-bridge` 的 DiagramEntry 因為出生時就是近似草稿，`approxNote`（「無原生橋接圖型別，以 4 欄 flowchart 近似」）永久保留。

## 7. 待拍板事項（本文件相關者）

- ADR-12 仍是草稿：approxNote 生命週期與保底鏈在拍板前均為建議案。
- 場景摘要的元素數門檻（暫定 300）需拿 expense-app 狗糧實測後定數（03-architecture 開放問題 5）。
- 失敗流是否成為 catalog 第 24 張圖型，留待 spec 回寫定案（FR-41 先以 diagram-guide 引導版驗證需求真偽）。
- DiagramEntry 是否另立第七份 schema，於 spec 回寫時決定。
