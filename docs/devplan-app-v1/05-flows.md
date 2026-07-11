# 開發文件 05：使用者流程與循序圖

## 1. 白話導讀

這份文件把 jarvis app v1「一個使用者從打開 app 到帶走一疊設計文件」的完整路徑畫成圖。前半是一張主流程圖，讓你一眼看懂整趟旅程的順序與岔路；後半是六張循序圖（sequence diagram，把「誰在什麼時候呼叫誰」按時間軸攤開的圖），每張對準一個關鍵時刻：一般聊天的一輪、AI 畫圖的一輪、人改完圖 AI 讀回的一輪、第一次設定金鑰、畫到一半斷線怎麼續、按住說話怎麼送。最後附一張邊界情境對照表，講清楚「東西壞掉時使用者看到什麼、系統必須做什麼」。

貫穿全篇的例子與整個設計包相同：獨立開發者阿哲拿 iPad 用 jarvis 規劃「全家記帳 App」。畫面與互動的原始定義在 [../design-2026-07-10/02-experience.md](../design-2026-07-10/02-experience.md)（體驗設計，含畫面配置與 28 條驗收翻譯表），模組職責與協定的原始定義在 [../design-2026-07-10/03-architecture.md](../design-2026-07-10/03-architecture.md)（系統架構）。本文不改任何已拍板的行為，只把它們串成可以照著實作與驗收的時序。

出場的元件一律用正典名稱：對話迴圈引擎 DialogueLoopEngine（`packages/core/src/engine/`）、決定性路由器 Router（`packages/core/src/router.ts`）、階段引導 StageGuide（`packages/core/src/stageGuide.ts`）、質詰閘門 ChallengeGate（`packages/core/src/challengeGate.ts`）、清洗通道 Sanitize（`packages/core/src/sanitize.ts`）、schema 驗證 Validate（`packages/core/src/validate.ts`）、卷宗寫入器 DossierWriter（`packages/core/src/dossier/`）、場景協作層 SceneBridge（`packages/app/src/scene-bridge/`）、AI 呼叫層 ApiClient（`packages/app/src/api-client/`）、金鑰保管 KeyVault（`packages/app/src/key-vault/`）、語音輸入 VoiceInput（`packages/app/src/voice/`），以及 UI 元件 ChatPanel、CanvasHost、FileCabinet、Settings（`packages/app/src/ui/`）。

## 2. 使用者主流程圖

這段在講什麼：從第一次打開 app 到把卷宗分享出去，使用者會依序經過哪些站、在哪裡分岔。圖中每個節點的畫面細節都定義在 [../design-2026-07-10/02-experience.md](../design-2026-07-10/02-experience.md) 的對應章節，對照表附在圖後。

```mermaid
flowchart TD
    start([首次啟動：歡迎頁]) --> choice{選哪顆鍵？}
    choice -->|先逛逛範例| demo[離線瀏覽內建範例卷宗<br/>（記帳 App）]
    demo --> choice
    choice -->|開始設定| byok[BYOK 金鑰頁：<br/>貼上金鑰、按「測試連線」]
    byok --> vtest{驗證結果}
    vtest -->|金鑰不對 401| bad[「這把鑰匙開不了門」<br/>附重貼鍵，輸入不清空] --> byok
    vtest -->|沒網路| offline[「金鑰先幫你收好，等等再測」<br/>可先進 app 逛範例] --> byok
    vtest -->|額度不足| quota[「鑰匙是對的，額度不夠了」<br/>附充值連結] --> byok
    vtest -->|連線正常| main[進主畫面：<br/>「嗨，說說看你想做什麼？」]
    main --> talk[對話起步：一輪一問，<br/>StageGuide 引導提問]
    talk --> mature{三軸成熟度<br/>皆達 0.7？}
    mature -->|未達標| talk
    mature -->|達標| draw[產圖輪：Router 定圖，<br/>AI 草稿逐批上畫]
    draw --> edit[人改圖：Apple Pencil 直接畫，<br/>pen-only 防誤觸]
    edit --> readback[AI 讀回續問：SceneDigest 比對，<br/>接住人改了什麼]
    readback --> more{還要繼續談？}
    more -->|繼續| talk
    more -->|「先到這裡」| wrap[收場總結回合（FR-37 三合一）：<br/>整卷回讀、場景走查、NFR 輕問]
    wrap --> cabinet[檔案櫃輸出：<br/>翻閱、分享匯出整份卷宗]
    cabinet --> done([下次打開接著談，<br/>session.json 記得談到哪])
```

節點與體驗設計章節的對照如下。每一列的連結指向該節點畫面與話術的權威定義處。

| 流程節點 | 定義章節 | 該處講什麼 |
|---|---|---|
| 首次啟動與歡迎頁 | [02 §4.1](../design-2026-07-10/02-experience.md) | 歡迎頁的兩顆鍵與離線範例卷宗 |
| BYOK 設定與三種失敗話術 | [02 §4.1、§3.3](../design-2026-07-10/02-experience.md) | 金鑰頁畫面、驗證方式與失敗分支 |
| 對話起步與階段引導提問 | [02 §4.2](../design-2026-07-10/02-experience.md) | 一輪一問、三軸成熟度在幕後打分 |
| 三軸達標產圖 | [02 §4.3](../design-2026-07-10/02-experience.md) | 分批上畫的節奏與可中斷規則 |
| 人改圖 | [02 §4.4](../design-2026-07-10/02-experience.md) | pen-only 分工與吸附綁定的首次提示 |
| AI 讀回續問 | [02 §4.5](../design-2026-07-10/02-experience.md) | SceneDigest 比對機制與「請 jarvis 看看」鍵 |
| 收場總結回合 | [04 補遺 FR-37](../design-2026-07-10/04-gap-rulings-addendum.md) | 整卷回讀、場景走查、NFR 輕問三合一的拍板內容 |
| 檔案櫃輸出 | [02 §4.7、§3.2](../design-2026-07-10/02-experience.md) | 檔案櫃畫面與分享匯出路徑 |

## 3. 循序圖

以下六張圖共用一條鐵律：所有不可信文字（使用者打字、語音轉出的文字、場景元素裡的字）進模型前必須先過清洗通道 Sanitize；所有 AI 產出與檔案讀寫邊界必須過 Validate 的 schema 驗證，驗不過一律 fail-closed（明確報錯或退保底，不偽裝正常）。

### 3.a 一般對話輪

這張圖在講什麼：使用者說一句話之後，DialogueLoopEngine 照五步狀態機（清洗、感知、判斷、產圖寫卷宗、存狀態）走完一輪的完整走法。參與者是使用者、ChatPanel、DialogueLoopEngine 與它內部的對話紀律檢查器 DisciplineChecker、Sanitize、ChallengeGate、ApiClient 與 Anthropic API。這一輪三軸還沒達標，所以「產圖」那一步是空跑，重點看三個檢查點：進門的清洗、生成問句前的挑戰閘門、出門前的紀律檢查。

```mermaid
sequenceDiagram
    participant U as 阿哲
    participant P as ChatPanel
    participant E as DialogueLoopEngine
    participant S as Sanitize
    participant G as ChallengeGate
    participant A as ApiClient（Anthropic API）
    participant D as DossierWriter

    U->>P: 「我跟我太太兩個人都會花錢…」
    P->>E: runTurn(state, { userText })
    E->>S: 步驟一：清洗輸入
    S-->>E: { text, flags }（命中注入樣式只打旗標，不消音）
    E->>A: 步驟二：感知——組 prompt（人格、當前 StageGuide、狀態摘要）發 SSE 串流
    A-->>E: 回話串流，含 report_signals 工具呼叫（phase 與三軸分數）
    E->>E: Validate 驗 report_signals；驗不過整輪退 StageGuide 保底問句
    E->>E: 步驟三：判斷——任一軸低於 0.7，本輪只續問不產圖
    E->>E: 先自查 SessionState 的 challengeConsent（狀態由引擎持有，閘門零 IO）
    E->>G: 檢查點：shouldChallenge(severity, alreadyChallengedThisTurn)
    G-->>E: 回傳是否放行與白話理由（一輪至多放行一條質詰）
    E->>E: DisciplineChecker 檢查回覆：問號計數（一輪一問）、<br/>模式宣告禁語 regex、單輪圖名計數
    Note over E: 可機械判定的違規（如模式宣告）當場攔下、<br/>要求模型重寫該句；其餘記 log 供驗收抽查（FR-32）
    E->>P: 回話串流逐字顯示，以一個問題收尾
    E->>D: 步驟五：存狀態——三軸分數、challengeConsent、<br/>本輪 SceneDigest 快照寫回 session.json
```

要點收束：這一輪的對話紀律不是靠模型自律，而是靠兩層機械防線——ChallengeGate 在生成問句之前節流質詰，DisciplineChecker 在回話送出之前攔下可機械判定的違規。感知訊號驗不過時整輪退保底，照 StageGuide 的 fallback 問句續問，不猜訊號。

### 3.b 產圖輪

這張圖在講什麼：三軸成熟度都過門檻的那一輪，圖是怎麼從對話裡長出來的。參與者比一般輪多了 Router、SceneBridge 與 CanvasHost。核心紀律是選圖在 LLM 之外：Router 查表定案，AI 只拿到那一張圖的畫圖指引（diagram-guide），自始至終沒有機會選圖（ADR-1）。

```mermaid
sequenceDiagram
    participant U as 阿哲
    participant E as DialogueLoopEngine
    participant R as Router
    participant A as ApiClient（Anthropic API）
    participant V as Validate
    participant B as SceneBridge
    participant C as CanvasHost（Excalidraw）
    participant D as DossierWriter

    U->>E: 第三輪回答送入（已過 Sanitize 與感知，同 3.a）
    E->>E: 判斷：三軸皆達 0.7
    E->>R: route(signal, rules, catalog)
    R-->>E: 主圖一張（橋接圖）加至多兩張備案；無命中丟 NoRouteError
    E->>A: 起草呼叫：只掛 emit_diagram 工具、只給橋接圖的 diagram-guide
    A-->>E: emit_diagram 工具呼叫（format 為 mermaid 或 skeleton 二選一）
    E->>V: 驗草稿（skeleton-draft.schema.json；含 FR-40 標題與圖例規則）
    alt 驗證通過
        V-->>E: 合法草稿
        E->>B: importMermaid(mmd) 或 applySkeleton(sk)（首版直畫；續畫與跨輪更新機制見 3.e）
        B->>C: updateScene 分批上畫——一批一個語意單位，<br/>每批間隔約 150 到 250 毫秒，人看著圖長出來
        Note over C: 畫布左上角浮小藥丸「jarvis 畫圖中… ▢停」；<br/>按停或筆尖落布，AI 立刻停筆讓人先畫
        E->>D: 寫卷宗：場景檔、SVG 匯出、diagrams.json 條目<br/>（近似圖必有 approxNote）、卡片、session.json 含場景快照
        D-->>E: 兩階段 fail-closed：先全部驗證再一次落盤，不落半套
        E->>U: 「我把剛剛聊的整理成一張圖，畫在右邊了。」
    else 驗證不過或轉換丟例外
        V-->>E: 拒絕整筆
        E->>U: fail-closed：「這張圖這步沒畫成」，改在對話裡貼等價的文字表格
        Note over E,C: 全程不出現不可編輯的靜態圖片，不寫壞場景檔、不留半張圖
    end
```

要點收束：五種原生圖型（flowchart、sequence、class、state、ER）走 Mermaid 轉入，其餘圖型走 skeleton 直出且必附 approxNote（近似說明）；兩條路壞掉時共用同一條保底鏈——退文字表格，絕不上靜態圖片。卷宗落盤與上畫在同一輪完成，兌現「說記就落盤」。

### 3.c 人改圖後的讀回輪

這張圖在講什麼：阿哲拿 Pencil 改完圖之後再開口，AI 怎麼知道他改了什麼。機制的核心是兩份快照的比較：上一輪存進 session.json 的場景摘要（SceneDigest，去掉座標只留結構與文字的摘要）對比當前畫布讀出的新摘要，差集就是「人改了什麼」（SceneDelta）。

```mermaid
sequenceDiagram
    participant U as 阿哲
    participant C as CanvasHost（Excalidraw）
    participant B as SceneBridge
    participant S as Sanitize
    participant E as DialogueLoopEngine
    participant A as ApiClient（Anthropic API）

    U->>C: Pencil 加一個框「小孩臨時要錢」，拉一條線黏到「全家共用一本帳」
    Note over C: 畫完即生效，場景 JSON 就是真相源（D3）；<br/>AI 在人改圖的沉默期間絕不主動插話
    U->>E: 下一次開口（按住說話或打字），或按「請 jarvis 看看」鍵
    E->>B: readScene()——getSceneElements() 轉成決定性摘要
    B->>S: 場景內每一段元素文字先過清洗通道
    S-->>B: 命中注入樣式就在 SceneDigest 打 injection_suspect 旗標
    B-->>E: 當前 SceneDigest（節點、連線、文字，無座標無樣式）
    E->>B: diffScene(session.json 裡的上一輪快照, 當前摘要)
    B-->>E: SceneDelta：哪些節點與連線是新增、刪除、改了文字
    E->>A: 組 prompt 附 SceneDelta（不是整份場景重讀）；<br/>元素數超過門檻時退化為分層摘要並如實標注「場景過大，僅摘要」
    A-->>E: 「你加了『小孩臨時要錢』——這種臨時支出也要三秒記完嗎？」
    E->>E: 存狀態：當前 SceneDigest 覆寫 session.json 的快照，供下一輪比對
```

要點收束：畫布截圖給視覺模型是選配升級，只在模型明說讀不懂結構摘要時才附一張，且必須先通過截圖通道護欄——場景內任何元素被打上 injection_suspect 旗標，本輪即禁用截圖（[03 架構 §6.3](../design-2026-07-10/03-architecture.md)）。

### 3.d BYOK 設定與驗證

這張圖在講什麼：第一次設定金鑰的成功路與三條失敗路。參與者是使用者、Settings 畫面、KeyVault 與 ApiClient。原則有二：KeyVault 是金鑰明文的唯一持有者，金鑰不掛 window、不進 React state tree、不進任何持久化狀態；任何失敗都不清空輸入框，fail-closed 但不刁難。

```mermaid
sequenceDiagram
    participant U as 阿哲
    participant St as Settings
    participant K as KeyVault
    participant A as ApiClient（Anthropic API）

    U->>St: 從密碼管理器貼上金鑰，按「測試連線」
    St->>K: validateKey(k)——先驗證，通過才存（fail-closed）
    K->>A: 發一次最便宜的呼叫（claude-haiku-4-5 打一聲招呼）驗證
    alt 連線正常
        A-->>K: 200
        St->>K: setKey(k)：驗證通過才寫入裝置鑰匙圈<br/>（iOS Keychain；桌機退為 localStorage）
        St-->>U: 「連線正常。金鑰只存在這台裝置的鑰匙圈，不會上傳。」
        St->>U: 畫面滑進主畫面：「嗨，說說看你想做什麼？」
    else 金鑰不對（401）
        A-->>K: 401
        St-->>U: 「這把鑰匙開不了門，檢查有沒有少貼一段。」附重貼鍵
        Note over St: 錯誤訊息不回顯金鑰本身，輸入框不清空
    else 沒網路
        A-->>K: 網路錯誤
        St-->>U: 「現在連不上網，金鑰先幫你收好，等等再測。」
        Note over St: 這是「先驗後存」的唯一明文例外：離線時允許先 setKey<br/>暫存金鑰但不標記為已驗證，恢復連線後仍要走 validateKey；<br/>期間可先進 app 逛離線範例卷宗（03-interfaces §4.3 的順序約定）
    else 額度不足（429 或欠費）
        A-->>K: 429
        St-->>U: 「鑰匙是對的，但帳戶額度不夠了。」附供應商充值連結
    end
```

要點收束：三種失敗話術逐字定義在 [02 體驗 §4.1](../design-2026-07-10/02-experience.md)。日後金鑰在對話中途失效（401）時，走邊界情境表的「金鑰失效」列：橫幅直達設定頁，草稿與場景原地保留。

> **T-20 安全複審追補（2026-07-10）第五種話術**：429 其實有兩種身分——「打太快被暫時限流」（API 回應的 error.type 是 rate_limit_error，等幾秒重試就好）與「帳務性額度不足」（要去充值）。混為一談會把只是手快的使用者誤導去充值頁，所以分開：速率限流的話術是「打得太快，被暫時限流了——等幾秒再試一次就好。」，帳務性額度不足維持上圖的「鑰匙是對的，但帳戶額度不夠了。」；分不出型別的 429 保守歸限流（「等等再試」比「以為欠費」誤導成本低）。上圖的 alt 分支維持原狀，權威分類邏輯在 `packages/app/src/api-client/` 的 `classifyApiError`。

### 3.e 串流中斷與續畫

這張圖在講什麼：AI 畫到一半斷線，怎麼在不弄丟人畫內容的前提下把圖補完。場景套用機制分兩軌，本節循序圖講的是軌一——同一輪內的串流中斷續畫與整張重畫，以圖為單位整批替換，不逐元素對齊：AI 畫的元素一律掛在同一個標記（同一個 frame——2026-07-10 拍板定案）之下，續畫時把該標記下的舊元素整批清掉、請 AI 完整重上一遍，人畫的元素一根都不動。這一軌不採逐元素增量比對，因為 Mermaid 轉換每次產生一批新的元素 id，逐元素對齊會對不回去而疊出分身。跨輪更新既有圖（FR-10 就地更新）屬軌二——AI 以帶語意鍵的 skeleton 輸出更新做 upsert，同鍵元素就地改內容、不動位置與尺寸（權威定義見 [spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)，歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)）。

```mermaid
sequenceDiagram
    participant U as 阿哲
    participant E as DialogueLoopEngine
    participant A as ApiClient（Anthropic API）
    participant B as SceneBridge
    participant C as CanvasHost（Excalidraw）

    E->>A: 起草呼叫，SSE 串流回傳中
    B->>C: 已上畫六個元素（全部掛在同一個 frame 標記下）
    A--xE: 串流中斷（網路斷或 5xx）
    Note over C: 已畫的元素保留，畫布藥丸變「畫到一半斷了 ▸繼續」
    E->>U: 如實告知：「我畫到一半斷了，剩下的還沒畫，按繼續我補完。」
    Note over E: 費用護欄：絕不自動重試——重試一律由人按鍵觸發，<br/>每按一次都是一次明白的花費決定
    U->>E: 按「▸繼續」
    E->>A: 重新起草：請 AI 把這張圖完整重出一遍（不是接著畫）
    A-->>E: 完整草稿（經 Validate，同 3.b 的驗證與保底鏈）
    E->>B: 續畫套用
    B->>C: 先整批清掉該 frame 標記下的舊 AI 元素
    B->>C: 再把新草稿分批上畫；人畫的元素全程不動
    E->>E: 落盤與存狀態照 3.b 走完
```

要點收束：機制分兩軌。軌一是本節的「同 frame 整批替換」，負責同一輪內的串流斷點補畫與整張重畫不疊影；軌二是跨輪更新既有圖（FR-10 就地更新）的語意鍵 upsert——同鍵元素就地改內容、不動位置與尺寸，更新草稿中不再出現的鍵其對應 AI 元素移除，人畫的元素與人拉到 AI 框上的連線全數保留。兩案曾在設計來源並存，2026-07-10 由產品擁有者拍板分軌（權威定義見 [spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)，歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)）；語意鍵有三個用途——草稿內元素互相指涉、讀回摘要時給模型穩定身分、跨輪 upsert 的比對鍵（介面細節見 [03-interfaces §4.1](./03-interfaces.md)）。

### 3.f 按住說話

這張圖在講什麼：語音輸入從按住到送出的全程，包含放開後的確認、送錯後的修正、以及辨識失敗的退路。參與者是使用者、ChatPanel、VoiceInput（殼層外掛，底層是 iOS 的語音辨識 SFSpeechRecognizer，支援 zh-TW 即時逐字）與 DialogueLoopEngine。預設是手動確認送出，因為 BYOK 之下每次誤送都是真金白銀。

```mermaid
sequenceDiagram
    participant U as 阿哲
    participant P as ChatPanel
    participant V as VoiceInput（SFSpeechRecognizer）
    participant E as DialogueLoopEngine

    U->>P: 按住「按住說話」大圓鍵
    P->>V: 開始辨識
    V-->>P: 即時逐字稿滾進輸入列（講錯的字眼看著它出現）
    alt 正常放開
        U->>P: 放開按鍵
        V-->>P: 辨識稿落進輸入框，等待確認（預設不自動送出）
        U->>P: 看一眼、按送出鍵
        P->>E: 文字進對話（先過 Sanitize，走 3.a 的一般輪）
    else 按住途中上滑
        U->>P: 上滑取消
        Note over P: 字不送、也不留（通用即時通訊慣例）
    else 辨識整段失敗
        V--xP: 辨識失敗
        P-->>U: fail-closed：「這段我沒聽清楚，可以再說一次或用打的。」
    else 麥克風權限被拒
        V--xP: 無權限
        P-->>U: 引導到系統設定；語音鍵降級隱藏，輸入列仍可打字
    end
    opt 送出後才發現錯字（修正後重送）
        U->>P: 長按自己那則訊息，選「修正後重送」
        P->>E: 以修正稿為準重新走一輪
        Note over P: 舊訊息標示「已修正」，不假裝沒發生
    end
```

要點收束：設定裡的「放開自動送出」開關是給熟手的例外，開啟後放開有一小段緩衝，期間點一下輸入框即取消自動送出。語音轉出的文字與打字享有完全相同的待遇：進模型前一律先過 Sanitize（不變式 15：口述文字也是不可信輸入）。

## 4. 邊界情境對照表

這段在講什麼：把 [02 體驗 §6](../design-2026-07-10/02-experience.md) 的邊界情境逐條轉錄成「使用者看到什麼、系統必須做什麼」的對照，共同原則是 fail-closed 三件套——照實說沒成、保住已有的、給一條可行動的下一步。

| 情境 | 使用者看到什麼 | 系統行為 |
|---|---|---|
| 斷線（離線） | 常駐橫幅「現在沒網路：畫布照用、卷宗照存，聊天要等連上」 | 本機功能全開；恢復連線自動收起橫幅；離線期間的畫布修改在下一輪照常被讀回 |
| API 呼叫失敗（5xx、逾時） | 「這句沒送成，你的話我留著」加重試鍵 | 輸入內容保留在框裡；重試由人按鍵觸發，不自動無限重試 |
| 金鑰失效（401） | 橫幅「你的金鑰失效了」，一鍵直達設定頁 | 草稿與場景原地保留；KeyVault 等待新金鑰，不清狀態 |
| 額度用盡（429、欠費） | 「鑰匙沒問題，額度不夠了」，附供應商充值連結 | 停止發出新請求；本機閱讀與畫圖不受影響 |
| 串流中斷（AI 畫到一半） | 已畫的保留，藥丸變「畫到一半斷了 ▸繼續」 | 按繼續後以圖為單位整批替換補畫，人畫的元素不動（機制見 3.e） |
| 離線開檔 | 檔案櫃與畫布全功能可用 | 只有要打 API 的動作提示需要網路，其餘照常 |
| 外部改檔（檔案時間戳變了） | 該檔沒開在畫布上則無感；開著則提示「這張圖在別處被改了」給二選一 | 沒開著就靜默更新檔案櫃清單；開著就讓使用者選「載入新版」或「保留我這版另存」，不默默覆蓋任何一邊 |
| 外部寫入壞檔（場景 JSON 不合 schema） | 畫布留舊景，提醒一次「檔案壞了我先擋下」 | Validate 擋下壞檔不載入；檔案修好後自動復原（沿用舊 e2e 第 25 條精神） |

補充一句範圍說明：外部改檔的實際來源在 v1 幾乎只有「桌機同時編輯同一卷宗」，因為 iCloud Drive 同步要不要開仍是 [01 產品定義](../design-2026-07-10/01-product.md) 的開放問題 2，本文不代答。
