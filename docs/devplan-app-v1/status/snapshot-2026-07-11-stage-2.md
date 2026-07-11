# 進度快照：2026-07-11 第二階段（機器側全部收工）

## 1. 白話導讀

這份快照接續 [第一份](./snapshot-2026-07-10-stage-1.md)，給「沒有跟著開發對話走」的人看。一句話總結現況：**app 已經可以在瀏覽器裡完整跑通「聊天 → 自動畫圖 → 落盤卷宗 → 檔案櫃翻閱」的全流程，背後有 12 條端對端（e2e，模擬真使用者操作瀏覽器）測試與約 1,400 條自動化測試撐腰；剩下沒做完的每一件事，都需要真 iPad、macOS 或產品擁有者本人才能動。** 那些事集中列在文末，並會另有一份整理好的操作包（owner-checklist）。

## 2. 進度

任務板（docs/devplan-app-v1/06-tasks.md）共 31 張卡，此刻的分布：

| 波次 | 完成 | 待擁有者的部分 |
|---|---|---|
| Wave 0 地基 | T-01～T-04（4/4） | — |
| Wave 1 真機閘門 | T-05 網頁側、T-08 文案側 | T-05 裝機簽核、T-06 六判準、T-07 真機煙霧、T-08 憑證與測試員 |
| Wave 2 方法論核心 | T-09～T-15、T-31、T-16 離線側（9/9 機器側） | T-16 帶金鑰跑真模型比對 |
| Wave 3 畫布與 UI | T-17～T-26（10/10；T-17 標真機閘門註記） | — |
| Wave 4 發版 | T-27 程式側 | T-27 真機口述、T-28 清單簽核、T-29 發版、T-30 狗糧驗收 |

相對第一份快照，新收攏八張卡：T-16（離線重放工具）、T-20（金鑰保管與四道費用護欄）、T-21（對話面板）、T-23（檔案櫃）、T-24（設定頁）、T-25（app 組裝層＋e2e 十二條）、T-26（舊卷宗單向遷移）、T-27（語音輸入程式側）。（T-22 畫布宿主在上一份快照定稿當下剛結案，其修繕故事也屬本階段。）

審查依然不是走過場，挑四件本階段最有代表性的：

1. **「假的過」防禦——真機改名可能不覆蓋既有檔**（T-25，HIGH）：卷宗落盤最後一步是「改名蓋掉正式檔」。開發與測試用的記憶體假檔案系統一律默默覆蓋，但 iOS 原生檔案系統可能拒絕覆蓋——若真如此，第一次存檔之後的**每一次**更新都會整批失敗，而所有測試永遠是綠的。已改成防禦性寫法（先刪目的地再改名），並給假檔案系統加了「嚴格模式」讓測試能真的模擬不覆蓋的平台。
2. **同一條路徑逃逸，兩個地方各中一次**（T-23 讀、T-26 寫，HIGH／CRITICAL）：卷宗清單檔（diagrams.json）的「鍵」是外部檔案內容，不可信。有心人把鍵改成 `../../別人的卷宗/...`，檔案櫃會把別的卷宗的圖偽裝成正常圖顯示（唯讀級）；遷移腳本更會照著它**寫檔到卷宗外**（任意寫檔級，直接踩「禁止寫入使用者既有檔案」紅線）。已抽成一份共用防線（正典路徑重建、嚴格比對，不符即拒），兩個消費者共用同一份，杜絕第三個消費者再犯。
3. **語音鍵沒抓住手指**（T-27，CRITICAL）：「按住說話、上滑取消」的手勢本質是手指會滑出按鍵範圍，但實作沒呼叫 pointer capture（把後續事件釘在原按鍵上的瀏覽器機制）——真機上手指一滑出去，放開的事件就收不到，麥克風關不掉、畫面卡在「聽著呢」。jsdom 測試直接對按鍵派發事件、完全測不出。已補 capture 與同指判定。
4. **選字的 Enter 順便把訊息送出去**（T-21，HIGH）：中文輸入法按 Enter 選字時，同一次實體按鍵可能在組字結束的同一瞬間再派發一個「看起來正常」的 Enter——聊天 App 的經典誤送 bug。原本的兩道保險其實是同一個訊號的兩種讀法，防不住這一種。已補「組字剛結束的極短時間窗內不送出」第三道守衛。

## 3. 現在能用什麼（使用者視角）

**技能形態（Claude Code 裡的 jarvis）——照舊完整可用**，與第一份快照相同（反寫引擎退役、改圖用講的、資料資產已升級）。

**app 形態——開發者在瀏覽器可以跑「完整的 app」了。** 這是本階段最大的變化：

- 在 packages/app 跑 `npm run dev`，打開的**主頁面就是完整版面**：左邊聊天、右邊 Excalidraw 畫布、檔案櫃抽屜、設定頁、斷線橫幅、按住說話的語音鍵，全部接好。
- 到設定頁貼上自己的 Anthropic API 金鑰（BYOK）、測試連線通過後，就能真的聊天、讓它畫圖、翻卷宗——桌機瀏覽器版已可實際使用（金鑰存瀏覽器會顯示「比鑰匙圈弱」的誠實提醒）。
- pen-only 試驗頁仍在 `#/spike` 保留，供真機手感測試。
- **仍然沒有可安裝到 iPad 的版本**——裝機需要 macOS 與 Xcode（步驟清單見 spike-notes.md §7）；真機限定的三件事（鑰匙圈外掛接線、原生語音埠、檔案 App 整合）介面都已就位、以注入方式留好插槽。

## 4. 系統現況圖

四張圖全部畫「已蓋好的部分」（機器側已無進行中元件）；僅真機接線項在標籤註明。圖為手寫 Mermaid、經 mmdc 真渲染驗證語法；版面為自動排版的近似呈現（approxNote：非人工排版正本）。

### 4.1 C4 系統脈絡圖（C1）——誰在用、連到哪

圖例：實線＝已通；標「待真機」＝介面就位、原生接線留 macOS 階段。

```mermaid
flowchart LR
    user["產品擁有者（設計討論的主人）"]
    subgraph jarvis["jarvis 設計共探器（同一套方法論、兩種形態）"]
        skill["技能形態：Claude Code 內的 jarvis（Python）"]
        app["app 形態：瀏覽器已可完整跑（TypeScript；iPad 裝機待 macOS）"]
    end
    api["Anthropic API（api.anthropic.com）"]
    fs["裝置檔案系統：設計卷宗（檔案 App 可見，待真機）"]
    user -->|"聊天、看圖、手繪批註"| skill
    user -->|"聊天、畫布、語音（瀏覽器）"| app
    skill -->|"由宿主 Claude Code 代為呼叫"| api
    app -->|"BYOK 自帶金鑰直連，SSE 串流"| api
    skill -->|"讀寫卷宗"| fs
    app -->|"兩階段落盤（瀏覽器用記憶體件，真機換 Capacitor）"| fs
```

### 4.2 C4 容器圖（C2）——monorepo 裡有哪些箱子

圖例：括號內為該容器目前的自動化測試數；虛線＝守門用的掃描關係。

```mermaid
flowchart TB
    subgraph repo["jarvis monorepo"]
        assets["assets/ 共用資料資產：圖目錄 23 張、路由規則、階段引導、六份 schema（ajv 6/6）"]
        core["packages/core：方法論核心與引擎（378 條測試）"]
        appc["packages/app：UI、組裝層、ApiClient、SceneBridge、落盤、金鑰、語音、遷移（374 條單元＋19 條 e2e）"]
        shell["packages/shell：Capacitor iOS 原生殼（編譯驗證待 macOS）"]
        pyskill["src/jarvis：Python 技能形態（pytest 583 條）"]
        guard["tools/arch-guardrails：架構紀律測試（43 條）"]
        replay["tools/golden-replay：感知品質重放工具（離線驗證 6 條）"]
    end
    core -->|"啟動即讀取並驗證"| assets
    pyskill -->|"只讀共用資產"| assets
    appc -->|"import 純函式核心"| core
    shell -->|"包裝 app 的 web 建置產物"| appc
    replay -->|"逐輪重放真引擎"| core
    guard -.->|"掃四條圈禁：core 不碰 app、Excalidraw 只在 scene-bridge、金鑰字面量與 getKey 呼叫點圈禁"| repo
```

### 4.3 C4 元件圖（C3，app 形態內部）——組裝層把引擎與手腳接成一台 app

圖例：「注入」＝對方不直接 import 實作，由組裝層（app-shell）把真件塞進去；全部已完工並有測試。

```mermaid
flowchart TB
    subgraph shellmod["app-shell 組裝層（真件組裝與版面）"]
        appshell["AppShell：平板分割版面與依賴注入"]
        driver["turnDriver：引擎事件流翻譯、跨輪狀態接續"]
        aports["assetPorts：資產靜態烤入（import.meta.glob）"]
        bfs["browserFs：瀏覽器記憶體檔案系統（真機換 Capacitor）"]
    end
    subgraph coremod["packages/core（純函式層）"]
        engine["DialogueLoopEngine：五步狀態機"]
        discipline["DisciplineChecker：一問上限、不宣告模式、圖名上限"]
        router["Router：決定性選圖"]
        gate["ChallengeGate：質詰閘門（tension 生命週期已通）"]
        sanitize["Sanitize：清洗通道（五入口全收口）"]
        validate["Validate：六份 schema（靜態 JSON import）"]
        dossierfn["Dossier 純函式與規範化序列化"]
    end
    subgraph appmod["packages/app（碰真實世界的層）"]
        apiclient["ApiClient：SSE、工具拼裝、四道費用護欄"]
        keyvault["KeyVault：金鑰唯一持有者（鑰匙圈接線待真機）"]
        bridge["SceneBridge：唯一可碰 Excalidraw、兩軌套用"]
        writer["DossierWriter：兩階段落盤（防禦性改名）"]
        migrate["migration：舊卷宗單向遷移（共用路徑防線）"]
        canvas["CanvasHost：分批上畫、人動筆中斷、減少動態"]
        chat["ChatPanel：串流顯示、IME 三道守衛、防重送"]
        cabinet["FileCabinet：檔案櫃（點圖即載回、壞檔攔截）"]
        settings["Settings：金鑰面板（窄口）、偏好、橫幅、空狀態"]
        voice["VoiceInput：按住說話（pointer capture、桌機退化）"]
    end
    appshell --> driver
    appshell --> aports
    appshell --> bfs
    driver -->|"runTurn"| engine
    engine --> discipline
    engine --> router
    engine --> gate
    engine --> sanitize
    engine --> validate
    engine -->|"注入"| apiclient
    engine -->|"注入"| bridge
    engine -->|"注入"| writer
    apiclient -->|"keyProvider 注入"| keyvault
    writer --> dossierfn
    migrate -->|"轉入經 SceneBridge"| bridge
    canvas -->|"轉交控制柄"| bridge
    chat -->|"事件流"| driver
    cabinet -->|"點圖載回（OpenDiagramPort）"| bridge
    settings -->|"validateKey 與 setKey（拿不到明文）"| keyvault
    voice -->|"辨識稿填入輸入框"| chat
```

### 4.4 循序圖：一輪對談全流程（含質詰生命週期與費用護欄）

圖例：alt＝依條件走其中一條；此圖對應引擎逐步測試與 e2e 第 23 條。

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
    U->>C: 打字或語音落稿後送出
    C->>E: 使用者文字
    E->>E: 軟上限檢查（超限即零呼叫、先問再續）
    E->>E: 清洗（Sanitize 打旗標）
    E->>A: 感知呼叫（report_signals，含 tension 張力回報）
    A->>M: SSE 串流（快取讀寫都計費入帳）
    M-->>A: 三軸成熟度、階段、張力
    A-->>E: 工具結果（拼裝完整才吐、失敗絕不自動重試）
    E->>E: 訊號過 schema（驗不過退保底問句）
    E->>E: 質詰閘門拍板（獲准才問、一輪至多一條、記入卷宗）
    alt 三軸達標且該畫圖
        E->>A: 起草呼叫（只給選定那張圖的指引）
        A-->>E: 骨架草稿（近似必帶 approxNote）
        E->>B: applySkeleton（撞既有圖走語意鍵 upsert，不碰人畫元素）
        E->>W: commitPlan（兩階段，失敗整批歸零）
    else 未達標
        E->>E: 不產圖，續用問句陪聊
    end
    E->>W: saveSession（投影過 schema 才寫）
    E-->>C: 定稿回覆（紀律檢查後）逐段顯示
```

### 4.5 循序圖：檔案櫃點圖載回與壞檔攔截

圖例：此圖對應 e2e 第 13、25、27 條；「安全鍵防線」即 T-23／T-26 共用的正典路徑重建比對。

```mermaid
sequenceDiagram
    autonumber
    participant U as 使用者
    participant F as FileCabinet
    participant K as 安全鍵防線 safeManifestKey
    participant V as 結構驗證 validateSceneRaw
    participant B as SceneBridge
    U->>F: 打開檔案櫃（清單由輪詢自動更新）
    F->>K: 逐條核對 diagrams.json 的鍵
    alt 鍵不合正典（如夾帶 ../）
        K-->>F: 拒收，標「無效條目」且不可點
    else 鍵合法
        K-->>F: 回安全路徑
    end
    U->>F: 點一張圖
    F->>F: 讀場景檔（檔剛好被刪則顯示佔位、不壞版面）
    F->>V: 結構驗證（JSON、頂層、元素逐個是物件）
    alt 場景檔壞了
        V-->>F: 擋下
        F-->>U: 白話提示一次、畫布留在舊景
    else 通過
        F->>B: loadSceneDocument 載回畫布
        B-->>U: 畫布切到該圖、頂欄顯示圖名
    end
```

## 5. 測試與品質現況

- **測試數（主 agent 親測，非轉述）**：packages/core 378、packages/app 單元 374、架構紀律 43、Playwright e2e 19 過（另 5 條 skip＝佈景主題拍板豁免 2 條＋真機專屬合約 3 條）、Python pytest 583 過 1 條既有跳過、六份 schema ajv 全過——合計約 1,400 條。
- **審查輪次（兩階段合計）**：14 輪（13 次 code-reviewer＋1 次 security-reviewer），結論分布 1 APPROVE、7 WARNING、6 BLOCK；所有 CRITICAL 與 HIGH 全修、MEDIUM 幾乎全修，每輪修繕都附先紅後綠證據並由主 agent 重跑驗證。
- **三則審查追補決策**（規格缺口由審查暴露、主 agent 裁決、待擁有者知悉，均在 docs/decisions/）：快取寫入計費欄位、session schema 圖條目 v1/v2 並收、report_signals 補張力回報（質詰生命週期）。

## 6. 接下來

**等待產品擁有者**：整理好的操作包見 `docs/devplan-app-v1/owner-checklist.md`（主 agent 正在彙整）——macOS 裝機與 pen-only 簽核（T-05/T-06）、真機煙霧測試（T-07）、發版前置物（T-08）、帶金鑰跑 golden set 真模型比對（T-16）、真機口述十句（T-27）、發版清單簽核與 TestFlight（T-28/T-29）、自我狗糧驗收（T-30）。

**機器側遺留小卡（不擋真機驗證，擇期處理）**：分批上畫節奏接引擎（ScenePort 需非同步化）；引擎補 AbortSignal（上游串流真掐斷）；CI 疊一層秘密掃描工具（gitleaks 類，補純文字圈禁的天生界線）；diagrams.json 格式收斂（mermaidDraft 欄位張力，記於 04-data §7 收尾清單）；dossier-writer 與 migration 的原子寫入抽共用；技能形態開始落盤逐輪感知訊號（為 golden set 建立逐輪基準）。
