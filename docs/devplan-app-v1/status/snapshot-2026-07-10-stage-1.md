# 進度快照：2026-07-10 第一階段（Wave 2 核心與 Wave 3 前半收攏）

## 1. 白話導讀

這份快照給「沒有跟著開發對話走」的人看：翻完就知道 jarvis app v1 現在蓋到哪、此刻打開系統實際能用什麼、系統長什麼樣。一句話總結現況：**方法論的大腦（對話引擎與五個決定性模組）已經在 TypeScript 側全部長好並通過審查，畫布協作層與卷宗落盤也完工；正在拼的是 UI 面板與金鑰保管的最後複審，還沒有可以裝上 iPad 的成品。** 所有需要真機（實體 iPad 加 macOS）或產品擁有者親自操作的事，都集中列在文末等待清單。

## 2. 進度

任務板（docs/devplan-app-v1/06-tasks.md）共 31 張卡，此刻的分布：

| 波次 | 完成 | 進行中 | 待做 | 需要擁有者的部分 |
|---|---|---|---|---|
| Wave 0 地基 | T-01～T-04（4/4） | — | — | — |
| Wave 1 真機閘門 | — | T-05（網頁側完成）、T-08（文案已備） | T-06、T-07 | T-05 裝機簽核、T-06 六判準、T-07 真機煙霧、T-08 憑證與測試員 |
| Wave 2 方法論核心 | T-09～T-15、T-31（8/9） | T-16（離線工具先行） | — | T-16 帶金鑰跑真模型比對 |
| Wave 3 畫布與 UI | T-17（程式側）、T-18、T-19、T-22（4/10） | T-20、T-21、T-23 | T-24、T-25、T-26 | — |
| Wave 4 發版 | — | — | T-27～T-30 | T-29 發版、T-30 狗糧驗收 |

這一階段做完的事，用一句話講：**把 Python 技能形態的方法論核心完整移植成 app 用的 TypeScript 程式庫，並新寫了三塊 app 才有的東西——對話迴圈引擎、Excalidraw 場景協作層、卷宗落盤轉接層。** 每張卡都走完「實作 → 審查 → 修 CRITICAL/HIGH」的固定流程，七輪審查共修掉 4 條 CRITICAL、10 條 HIGH。挑四件最有代表性的講，讓你知道審查不是走過場：

1. **畫布的 frame 名稱是一條沒過清洗的注入通道**（T-17，CRITICAL）：使用者在畫布上任何文字都要先過清洗（sanitize，把可疑的指令注入樣式打上旗標）才能進到 AI 的視野，但「frame 的名稱」這個欄位漏了——有心人在框名裡寫指令就能直達模型。已補清洗並讓它能觸發「本輪禁用截圖」的保險。
2. **卷宗落盤的「假回滾」**（T-18，CRITICAL）：落盤設計是兩階段（先寫暫存檔、再改名就位），但改名到一半失敗時，程式只清了暫存檔、沒清已就位的半套檔案，錯誤訊息卻宣稱「已回滾、未留半成品」。對一個把「誠實」寫進骨子裡的產品，訊息與事實不符比失敗本身更嚴重。已改成真正歸零並用測試鎖住。
3. **招牌的「會反問的副駕」在 app 裡永遠不會發動**（T-15，HIGH）：質詰閘門只會「讀」質詰清單來決定能不能反問，但整個 app 沒有任何地方會「寫」這份清單——真實對話從空清單開始，反問永遠不獲准。已依兩層模型原則補上通道：模型每輪可回報「張力」（使用者自相矛盾的點），決定性閘門拍板要不要問。
4. **近似圖的出生紀錄會靜默消失**（T-15，CRITICAL）：跨輪更新一張圖時，卷宗裡的圖條目完全沒被刷新，近似註記（approxNote，「這張圖是近似畫法」的誠實標記）不會寫進去——直接違反專案明文禁令。已改成條目隨每次草稿刷新。

另有三則「審查追補」決策紀錄（見第 5 節），都是規格本身的缺口由審查暴露、主 agent 裁決補完、留待擁有者事後知悉的類型。

## 3. 現在能用什麼（使用者視角）

**技能形態（Claude Code 裡的 jarvis）——完整可用。** 在本 repo 的 Claude Code 對它說「我想做一個⋯⋯」就能開始：它陪你聊、自動挑圖畫圖、把結論沉澱成設計卷宗（intent.md、架構圖、README）。今天起有兩個變化：反寫引擎已退役——你在檢視器上手繪批註後，改圖只剩「用講的」請它重畫，不再有手勢自動反寫；資料資產升級了（階段引導會主動提議回改舊結論、時序圖會主動畫失敗分支、卡片多了「怎麼驗」「成了的樣子」兩個欄位）。

**app 形態——開發者可跑，最終使用者還不能用。** 具體來說：

- 開發機上 `npm run dev`（packages/app）後在網址加 `#/spike`，可以玩 pen-only 畫布試驗頁（Excalidraw 白板、兩種防手掌方案的切換開關）——這是給真機手感測試用的載體，不是產品頁面。
- 引擎、路由器、清洗、卷宗寫入、金鑰保管、畫布協作這些都已是「測試齊全的程式庫」，但還沒拼成一個能打開就聊天畫圖的 app：對話面板（ChatPanel）與檔案櫃（FileCabinet）正在寫，設定頁（Settings）未動工，整合組裝在後面的卡。
- 沒有任何可安裝到 iPad 的版本——裝機需要 macOS 與 Xcode（步驟已寫成清單，見 spike-notes.md §7）。

## 4. 系統現況圖

以下四張圖畫「已經蓋好的部分」，進行中的元件在標籤註明（進行中）、關係用虛線。本快照的圖是手寫 Mermaid、經 mmdc 真渲染驗證語法；版面為自動排版的近似呈現（approxNote：非人工排版正本）。

### 4.1 C4 系統脈絡圖（C1）——誰在用、連到哪

圖例：實線＝已通、虛線＝開發中的路徑。

```mermaid
flowchart LR
    user["產品擁有者（設計討論的主人）"]
    subgraph jarvis["jarvis 設計共探器（同一套方法論、兩種形態）"]
        skill["技能形態：Claude Code 內的 jarvis（Python）"]
        app["app 形態：iPad 獨立 app（TypeScript，開發中）"]
    end
    api["Anthropic API（api.anthropic.com）"]
    fs["裝置檔案系統：設計卷宗（檔案 App 可見）"]
    user -->|"聊天、看圖、手繪批註"| skill
    user -.->|"聊天加手繪（拼裝中）"| app
    skill -->|"由宿主 Claude Code 代為呼叫"| api
    app -.->|"BYOK 自帶金鑰直連，SSE 串流"| api
    skill -->|"讀寫卷宗"| fs
    app -.->|"讀寫卷宗（轉接層已完工）"| fs
```

### 4.2 C4 容器圖（C2）——monorepo 裡有哪些箱子

圖例：括號內為該容器目前的自動化測試數；虛線＝守門用的掃描關係。

```mermaid
flowchart TB
    subgraph repo["jarvis monorepo"]
        assets["assets/ 共用資料資產：圖目錄 23 張、路由規則、階段引導、六份 schema（ajv 6/6）"]
        core["packages/core：TypeScript 方法論核心與引擎（375 條測試）"]
        appc["packages/app：React UI、ApiClient、SceneBridge、落盤與金鑰（約 222 條以上測試）"]
        shell["packages/shell：Capacitor iOS 原生殼（編譯驗證待 macOS）"]
        pyskill["src/jarvis：Python 技能形態（pytest 583 條）"]
        guard["tools/arch-guardrails：架構紀律測試（41 條）"]
    end
    core -->|"啟動即讀取並驗證"| assets
    pyskill -->|"只讀共用資產"| assets
    appc -->|"import 純函式核心"| core
    shell -->|"包裝 app 的 web 建置產物"| appc
    guard -.->|"掃描三條圈禁：core 不碰 app、Excalidraw 只在 scene-bridge、金鑰只在 key-vault"| repo
```

### 4.3 C4 元件圖（C3，app 形態內部）——引擎與它的手腳

圖例：「注入介面」＝引擎不直接 import 對方，由組裝層把實作塞進來，方便測試與圈禁；標（進行中）者尚未完工，其關係用虛線。

```mermaid
flowchart TB
    subgraph coremod["packages/core（純函式層，Node 可測）"]
        engine["DialogueLoopEngine：每輪五步（清洗、感知、判斷、產圖寫卷宗、存狀態）"]
        discipline["DisciplineChecker：一問上限、不宣告模式、圖名上限"]
        router["Router：決定性選圖（LLM 之外查表）"]
        gate["ChallengeGate：質詰閘門"]
        sanitize["Sanitize：清洗通道（所有不可信文字收口）"]
        validate["Validate：六份 schema 驗證（fail-closed）"]
        stage["StageGuide：階段引導載入"]
        dossierfn["Dossier 純函式：驗證計畫、渲染 intent 與 README、規範化序列化"]
    end
    subgraph appmod["packages/app（碰真實世界的層）"]
        apiclient["ApiClient：SSE 串流、工具拼裝、四道費用護欄"]
        keyvault["KeyVault：金鑰唯一持有者（安全複審中）"]
        bridge["SceneBridge：全 repo 唯一可碰 Excalidraw、兩軌套用"]
        writer["DossierWriter：兩階段落盤轉接"]
        canvas["CanvasHost：畫布宿主、分批上畫、人動筆中斷"]
        chat["ChatPanel：對話面板（進行中）"]
        cabinet["FileCabinet：檔案櫃（進行中）"]
    end
    engine --> discipline
    engine --> router
    engine --> gate
    engine --> sanitize
    engine --> validate
    engine --> stage
    engine -->|"注入介面"| apiclient
    engine -->|"注入介面"| bridge
    engine -->|"注入介面"| writer
    apiclient -->|"keyProvider 注入"| keyvault
    writer --> dossierfn
    canvas -->|"轉交 excalidrawAPI 控制柄"| bridge
    chat -.->|"runTurn 一輪對談"| engine
    cabinet -.->|"點圖載回畫布"| bridge
```

### 4.4 循序圖：一輪對談怎麼走（已實作並有逐步測試）

```mermaid
sequenceDiagram
    autonumber
    participant U as 使用者
    participant C as ChatPanel
    participant E as 引擎 runTurn
    participant A as ApiClient
    participant M as Anthropic API
    participant B as SceneBridge
    participant W as DossierWriter
    U->>C: 打字送出（中文組字中按 Enter 不會誤送）
    C->>E: 使用者文字
    E->>E: 步驟一：清洗（過 Sanitize，可疑樣式打旗標）
    E->>A: 感知呼叫（只掛 report_signals 工具）
    A->>M: SSE 串流
    M-->>A: 三軸成熟度、階段、張力回報
    A-->>E: 工具結果（input 拼裝完整才吐）
    E->>E: 步驟二：訊號過 schema 驗證（驗不過退保底問句）
    E->>E: 步驟三：判斷（質詰閘門、決定性路由器、三軸門檻 0.7）
    alt 三軸達標且該畫圖
        E->>A: 起草呼叫（只掛 emit_diagram，只給選定那一張圖的指引）
        A-->>E: 骨架草稿（近似必帶 approxNote）
        E->>B: applySkeleton（同輪整批替換或跨輪語意鍵 upsert，不碰人畫元素）
        E->>W: commitPlan（兩階段落盤，失敗整批歸零）
    else 未達標
        E->>E: 不產圖，繼續用問句陪聊
    end
    E->>W: saveSession（投影過 session schema 才寫）
    E-->>C: 回覆串流逐字顯示（至多一問收尾）
```

### 4.5 循序圖：AI 上畫途中人動筆（已實作並有假時鐘測試）

```mermaid
sequenceDiagram
    autonumber
    participant E as 引擎
    participant H as CanvasHost
    participant S as batchScheduler 節奏器
    participant B as SceneBridge
    participant U as 使用者
    E->>H: 多批骨架（一批＝一個語意單位）
    H->>S: 開始分批（每批間隔 150 到 250 毫秒；系統開「減少動態」則一次到位）
    S->>B: 第 1 批上畫
    S->>B: 第 2 批上畫
    U->>H: 筆落墨（pointerdown，人動筆）
    H->>S: 停止剩餘批次（AI 停筆讓人）
    H-->>E: onHumanInterrupt（已畫 2 批、共 4 批）
    E-->>U: 對話側補一句畫到哪停了
```

## 5. 測試與品質現況

- **測試數**：packages/core 375 條、packages/app 約 222 條以上（T-21、T-23 進行中持續增加）、架構紀律 41 條、Python 技能形態 pytest 583 條通過 1 條既有條件跳過、六份 schema ajv 全過。以上皆為主 agent 親測數字，非轉述。
- **審查輪次**：本階段七張卡各過一輪獨立 code review——T-14 與 T-05 與 T-19 與 T-22 為 WARNING（HIGH 與多數 MEDIUM 全修）、T-17 與 T-15 與 T-18 為 BLOCK（CRITICAL 與 HIGH 全修並附紅綠證據）；T-20 的 security-reviewer 複審進行中。
- **三則審查追補決策**（規格缺口由審查暴露、主 agent 裁決、待擁有者知悉，均在 docs/decisions/）：
  1. ApiClient 用量介面補「快取寫入」計費欄位——沒有它，費用估算系統性低估、軟上限該跳不跳。
  2. session schema 圖條目 v1/v2 並收＋lastSceneDigest 存放欄——舊卷宗不改動即通過與場景真相源並存的必要條件。
  3. report_signals 補 tension 與 challengeAnswered 欄位——補完質詰生命週期，讓「會反問的副駕」真的會發動。

## 6. 接下來

**進行中（機器側，無需等人）**：T-16 感知品質重放工具（離線部分）、T-20 安全複審收尾、T-21 對話面板、T-23 檔案櫃。之後接 T-24 設定頁、T-25 Playwright e2e 十二條、T-26 舊卷宗單向遷移、T-27 語音輸入（桌機退化路徑先行）。

**等待產品擁有者（集中一次處理，屆時會有整理好的操作包）**：

1. T-05／T-06：在 macOS 上裝機（步驟見 spike-notes.md §7），真 iPad 上照測試矩陣試兩種 pen-only 方案並簽核擇一，接著跑六判準 go/no-go。
2. T-07：真機上跑 SSE 與工具呼叫煙霧測試（需要一把測試金鑰）。
3. T-08：Apple 憑證、隱私頁上線（文案草稿已備，四處【待擁有者確認】）、內部測試員名單。
4. T-16：帶金鑰跑 golden set 真模型比對（指令與費用估算會隨工具交付）。
