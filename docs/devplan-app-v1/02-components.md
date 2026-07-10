# 開發文件 02：元件與元件間關係

本文件屬於 jarvis app v1 開發文件包。介面簽名細節統一放在 [03-interfaces](./03-interfaces.md)，本文只給介面名與職責。上游依據：[../design-2026-07-10/03-architecture.md](../design-2026-07-10/03-architecture.md)（架構設計，容器圖與模組分解的原始出處）、[../replan_2026-07-09.md](../replan_2026-07-09.md)（轉向拍板 D1 到 D5）、[../design-2026-07-10/04-gap-rulings-addendum.md](../design-2026-07-10/04-gap-rulings-addendum.md)（FR-34 到 FR-43 補強）。

## 1. 白話導讀

這份文件回答一個問題：**jarvis app 裡有哪些零件、每個零件管什麼、零件之間誰找誰**。

整個 app 可以想成一間工作室。「對話迴圈引擎」是工作室的主持人，每一輪對話它都照固定的五個步驟走一遍；它身邊有一排各管一事的專家——安檢員（清洗通道 Sanitize）負責檢查外來文字有沒有夾帶惡意指令，查表員（決定性路由器 Router）負責決定畫哪張圖，教練（階段引導 StageGuide）負責告訴主持人這個階段該問什麼、不該問什麼。畫圖的白板是現成的開源元件 Excalidraw，但全工作室只有一個人（場景協作層 SceneBridge）被允許碰白板的操作介面；同樣地，全工作室只有一個人（金鑰保管 KeyVault）被允許看到使用者的 API 金鑰明文。談出來的結論由檔案管理員（卷宗寫入器 DossierWriter）寫成本機檔案。

讀完本文你應該能做到兩件事：拿到任何一個元件的名字，就說得出它的邊界（它管什麼、明確不管什麼）；拿到任何一條「A 呼叫 B」的關係，就說得出 A 在什麼時機呼叫 B、傳什麼、拿回什麼。

## 2. 容器總覽圖

這段在講什麼：把所有元件放進一張圖，看清楚它們分別住在哪個套件（package）裡，以及執行期誰呼叫誰。

```mermaid
flowchart TB
    subgraph shell["packages/shell：Capacitor 原生殼（iPad；桌機為純瀏覽器不經殼）"]
        subgraph app["packages/app：React web app"]
            ui["UI 元件<br/>ChatPanel、CanvasHost<br/>FileCabinet、Settings"]
            canvas["Excalidraw 畫布元件"]
            bridge["SceneBridge<br/>場景協作層"]
            apiclient["ApiClient<br/>AI 呼叫層"]
            vault["KeyVault<br/>金鑰保管"]
            voice["VoiceInput<br/>語音輸入"]
            fsad["DossierWriter<br/>檔案系統轉接層"]
        end
        subgraph core["packages/core：方法論核心（TypeScript）"]
            engine["DialogueLoopEngine<br/>（內含 DisciplineChecker）"]
            router["Router"]
            guards["StageGuide、ChallengeGate<br/>Sanitize、Validate"]
            dcore["DossierWriter<br/>驗證與渲染純函式"]
        end
        native["原生外掛：語音辨識、鑰匙圈、檔案系統"]
    end
    assets[("assets/：兩形態共用的版本化資料資產")]
    files[("本機檔案：設計卷宗與場景 JSON")]
    api["Anthropic API（SSE 串流直連）"]
    skill["src/jarvis/：Python 技能形態"]

    ui --> engine
    voice --> ui
    voice --> native
    engine --> guards
    engine --> router
    engine --> bridge
    engine --> apiclient
    engine --> dcore
    dcore --> fsad
    dcore -->|exportScene| bridge
    fsad --> files
    bridge <--> canvas
    apiclient --> vault
    apiclient --> api
    vault --> native
    core --> assets
    skill -.同源讀取.-> assets
```

此圖為近似（用 flowchart 畫容器圖，歸屬與呼叫方向準確，圖例從簡）。

一條要先講明的規則：圖中箭頭是**執行期的呼叫方向**，套件的**依賴方向**相反——`packages/app` 依賴 `packages/core`，core 永不 import app。引擎需要用到 app 側的 SceneBridge、ApiClient 與檔案系統轉接層時，靠的是依賴反轉（dependency inversion）：core 只定義介面型別，app 在啟動時把實作注入引擎。這樣 core 保持可以在 Node 環境跑單元測試，不被瀏覽器與 Capacitor 綁住。

## 3. 元件規格卡

這段在講什麼：正典的 12 個元件，每個一張卡，宣告式寫五件事——負責什麼、不負責什麼、對外提供什麼、依賴誰、對應哪個既有 Python 資產與移植方式（直譯是照原邏輯逐行翻成 TypeScript，重寫是換引擎或換底層但守同一介面，新寫是本形態才出現的模組）。

### 3.1 對話迴圈引擎 DialogueLoopEngine — `packages/core/src/engine/`

- **負責**：引擎必須執行每回合的五步狀態機（清洗、感知、判斷、產圖寫卷宗、存狀態），並在每回合組裝系統提示（固定配方是對話人格與八條靈魂鐵律、當前階段的 StageGuide、會談狀態摘要、卷宗重點節錄、場景摘要）。引擎內含對話紀律檢查器 DisciplineChecker（FR-32）：用問號計數、模式宣告禁語比對與單輪圖名計數做機械檢查，可機械判定的違規當場攔下要求模型重寫。「判斷」步內含挑戰閘門檢查點：生成問句前先呼叫 ChallengeGate，一輪至多放行一條質詰。
- **不負責**：引擎不直接呼叫 Excalidraw（那是 SceneBridge 的事）、不碰金鑰與網路傳輸細節（委託 ApiClient）、不自己選圖（委託 Router）、不直接寫檔（委託 DossierWriter）。
- **對外提供**：`runTurn`（跑完一回合，回傳回覆、感知訊號與卷宗寫入清單）。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：Sanitize、StageGuide、Router、ChallengeGate、Validate、DossierWriter（皆在 core），以及由 app 注入的 SceneBridge 與 ApiClient 介面。
- **對應資產與移植**：**新寫**。藍本有二：`SKILL.md` 的對話協定（在技能形態裡主迴圈由 Claude 本人執行，app 形態改由這個引擎執行，模型只在被呼叫時說話與感知），以及 `mcp_server.py` 的 `continue_dialogue`（決定性支架在程式、問句由模型生成的職責劃分照抄它）。因為是新寫，另有感知品質驗收：拿 `examples/expense-app` 逐字稿當標準答案集，比對兩形態的三軸分數落點。

引擎持有的跨輪狀態是 SessionState：含 phase 與三軸成熟度、上一輪的場景摘要快照（SceneDigest）、質詰概括同意狀態（challengeConsent），每回合結束寫回 `session.json`。

### 3.2 決定性路由器 Router — `packages/core/src/router.ts`

- **負責**：Router 必須拿感知訊號查規則表（`assets/router-rules.json`），回傳剛好一張主圖加至多兩張備案；查無命中時丟出明確錯誤（NoRouteError），不得默默回空。
- **不負責**：Router 不解讀對話內容（訊號由模型產、引擎驗證後才進來）、不生成任何文字、不知道畫布存在。LLM 永不直選圖（ADR-1），23 張圖目錄整份永不進說話層提示。
- **對外提供**：`route`。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：只依賴 `assets/` 的 `router-rules.json` 與 `catalog.json` 兩份資料檔，零模組依賴。
- **對應資產與移植**：**直譯** `router.py`，純函式逐行翻；pytest 既有 17 條測資平移成 Vitest 案例，兩邊跑同一套期望值。

### 3.3 階段引導 StageGuide — `packages/core/src/stageGuide.ts`

- **負責**：StageGuide 必須載入指定階段的最新版引導檔（六階段十三版檔案，打包進 app 的靜態資源）並過 schema 驗證，把 goal、notGoals 與 hardRails 交給引擎組提示；當模型生成問句失敗時，`fallbackQuestion` 回傳題庫第一條當保底問句（fail-closed，FR-2）。
- **不負責**：StageGuide 不判斷現在是哪個階段（那是感知訊號加引擎門檻判斷的事），也不生成問句本身。
- **對外提供**：`loadGuide` 與 `fallbackQuestion`。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：Validate（載入時驗 schema）、`assets/stage-guides/`。
- **對應資產與移植**：**移植** `stage_guide.py`——介面照搬，IO 層從 Python 檔案掃描換成靜態資源載入；12 條測資平移。

### 3.4 質詰閘門 ChallengeGate — `packages/core/src/challengeGate.ts`

- **負責**：ChallengeGate 必須以零 IO 純函式判定本輪可否放行一條質詰：本場先取得一次概括同意、一輪至多質疑一條、低風險決策不質詰、使用者連續已讀不回即撤銷本場剩餘質疑權（FR-5，規則平台無關）。
- **不負責**：ChallengeGate 不保存狀態（challengeConsent 存在 SessionState、由引擎寫回 `session.json`）、不生成質詰句、不判斷風險等級（等級由感知訊號帶入）。
- **對外提供**：`shouldChallenge`。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：零依賴。
- **對應資產與移植**：**直譯** `challenge_gate.py`；23 條測資平移，半天量級。

### 3.5 清洗通道 Sanitize — `packages/core/src/sanitize.ts`

- **負責**：Sanitize 必須是所有不可信文字進模型前的唯一受認可通道，三步不變：截 8000 字元、清控制與零寬字元、約 30 條注入樣式打旗標（標旗不消音）。新形態收口五個文字入口：使用者打字、語音轉出文字、貼入的外部長文、場景元素裡的文字（經 readScene 回流），以及畫布截圖通道的前置安檢（全部元素文字通過且無 `injection_suspect` 旗標，才允許附截圖）。
- **不負責**：Sanitize 不中和 HTML（防 XSS 是 UI 渲染層用消毒渲染器的事，見 03-architecture §6.5）、不擋合法內容、不做任何語意判斷。
- **對外提供**：`sanitize`（回傳清洗後文字與旗標）。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：零依賴。
- **對應資產與移植**：**直譯** `sanitize.py`，regex 方言逐條核對（Python 行內 `(?-i:...)` 在 JS 要找等價寫法）；58 條測資平移，另重寫 no-bypass 架構測試且斷言範圍涵蓋截圖通道。

### 3.6 schema 驗證 Validate — `packages/core/src/validate.ts`

- **負責**：Validate 必須用 ajv（JSON Schema draft 2020-12）載入 `assets/schemas/` 的六份 schema（session、card、catalog、stage-guide、scene-digest、skeleton-draft），驗證所有 LLM 產出與檔案讀寫邊界；驗不過一律 fail-closed，整筆拒絕、明確報錯，不寫壞資料（FR-26）。
- **不負責**：Validate 不修補資料、不做預設值填充之外的任何轉換、不決定驗證失敗後的保底行為（那是各呼叫端的事，例如引擎退文字表格）。
- **對外提供**：`validate`（以 schema 名加資料驗證，回傳合格資料或錯誤清單）。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：ajv 套件與 `assets/schemas/`。
- **對應資產與移植**：**重寫** `lib/schema.py`（換驗證引擎）；既有 schema 案例平移，if/then 條件補測。

### 3.7 卷宗寫入器 DossierWriter — `packages/core/src/dossier/` 加 app 側檔案系統轉接層

- **負責**：DossierWriter 必須守兩階段 fail-closed：先全部驗證（路徑不逃逸、catalogId 存在、近似圖必有 approxNote、敘事段防清空），全過才一次落盤，不落半套。渲染 intent.md 與 architecture.md 的純函式住 core，並實作 04 補遺的輸出補強：決策照輕量 ADR 三段結構落盤（FR-36）、README 帶閱讀導讀（FR-39）、每張圖標題與圖例驗證（FR-40）、限制條件與 glossary.md 選填小節（FR-42）。實際寫檔由 `packages/app` 的檔案系統轉接層執行（Capacitor Filesystem，寫進 app 文件沙盒的 Documents 範圍，O-1 對應）。
- **不負責**：DossierWriter 不產生內容（卡片與敘事由引擎交來）、不碰畫布（場景檔內容由 SceneBridge 匯出後交來）、不寫卷宗目錄以外的任何位置。
- **對外提供**：core 層 `validatePlan`（純函式，吃寫入計畫、吐錯誤清單，空清單才准落盤）與三個渲染純函式 `renderIntentMd`、`renderArchitectureMd`、`renderReadme`（吃驗證過的寫入計畫、吐完整檔案內容），app 層 `commitPlan`（實際落盤）。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：Validate、`assets/catalog.json`（驗 catalogId）、SceneBridge（僅 `exportScene`：向它要場景檔內容與 SVG／PNG 匯出物）；app 轉接層依賴 Capacitor Filesystem。
- **對應資產與移植**：`dossier.py`（707 行）**驗證與渲染純函式直譯、落盤層重寫**；一致性 38 條測資平移，落盤層用 Playwright 補。diagrams 欄位改形為 DiagramEntry（sceneFile、exports、mermaidDraft、approxNote，正典見 03-architecture §5）。卡片三類（意圖卡、流程卡、價值假設卡）依 04 補遺擴欄：value 卡選填 `howToVerify`；承載能力塊的流程卡選填 `doneLooksLike`（能力塊落盤用哪類卡，正典拍板在 [04-data §3.3](./04-data.md)）。

### 3.8 場景協作層 SceneBridge — `packages/app/src/scene-bridge/`

- **負責**：SceneBridge 必須包住 Excalidraw 的全部接觸面——它是全 repo 唯一允許 import Excalidraw API 的模組（升版或換牌只改這一處）。五個介面：`importMermaid`（AI 的 Mermaid 草稿經 mermaid-to-excalidraw 轉入，五種原生圖型）、`applySkeleton`（套用 AI 的 skeleton 草稿，機制分兩軌：同一輪內的串流中斷續畫與整張重畫走整批替換——AI 畫的元素一律掛同一個 frame 標記，先清掉該標記下的舊 AI 元素、再全數上新元素，絕不疊影；跨輪更新既有圖（FR-10 就地更新）走語意鍵 upsert——同鍵元素就地改內容、不動位置與尺寸，更新草稿中不再出現的鍵其對應 AI 元素移除；兩軌都不碰人畫的元素）、`readScene`（把元素陣列轉成去座標、留結構與文字的 SceneDigest，每段元素文字先過 Sanitize）、`diffScene`（比對前後兩份摘要，產出人改了什麼的 SceneDelta）、`exportScene`（匯出 SVG 或 PNG）。語意鍵（catalogId 加節點名）寫在每個 AI 元素的 `customData`，用途有三：草稿內元素互相指涉（箭頭端點、frame 歸屬）、讀回摘要時給模型穩定的節點身分、跨輪 upsert 的比對鍵；Mermaid 僅用於一張圖的第一版草稿，之後的更新一律走帶語意鍵的 skeleton 路徑。機制的權威定義見 [spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)「場景套用機制分兩軌」段（歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)），時序展開見 [05-flows §3.e](./05-flows.md)。
- **不負責**：SceneBridge 不決定畫什麼（草稿由引擎經 Router 與模型取得）、不解讀人改圖的意圖（那是模型讀 SceneDelta 後的事）、不落盤卷宗條目（只提供場景檔內容與匯出物給 DossierWriter）。
- **對外提供**：上列五個介面。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：`@excalidraw/excalidraw`（經 CanvasHost 交出的 excalidrawAPI 控制柄）、`@excalidraw/mermaid-to-excalidraw`、core 的 Sanitize 與 Validate（skeleton 草稿與 SceneDigest 過 schema）。
- **對應資產與移植**：**新寫**。取代 `viewer/` 全套與 `rewrite.py`、`lib/mermaid_flow.py` 的手勢改寫引擎（D3 拍板淘汰）；對 `updateScene`、`getSceneElements`、`convertToExcalidrawElements` 與匯出四個上游 API 寫合約測試防 0.x 破壞性升版。

### 3.9 AI 呼叫層 ApiClient — `packages/app/src/api-client/`

- **負責**：ApiClient 必須包裝官方 `@anthropic-ai/sdk`（`dangerouslyAllowBrowser` 直連 api.anthropic.com），提供 SSE 串流、工具呼叫（`report_signals` 每輪必掛、`emit_diagram` 僅起草輪掛）與 prompt caching 標記（固定前綴快取）。四道費用護欄是內建職責：每回合 `max_tokens` 上限且 API 失敗絕不自動重試（重試由人按鍵觸發）、常駐回報本場累計 token 與估價（讀 usage 欄位）、單場軟上限超過時明講並待使用者點頭、固定前綴 prompt caching。模型分級（opus 主力對話、sonnet 廉價回合、haiku 工具性呼叫）由呼叫端指定等級、本層對映實際模型 id。
- **不負責**：ApiClient 不組提示內容（引擎的事）、不持有金鑰明文（每次請求當下向 KeyVault 取用）、不解析工具呼叫的語意（只交回結構化事件流）。依 ADR-13 決定 5，本層**不採用任何 agent framework**——迴圈路徑固定、護欄要可稽核，直接架在官方 SDK 上。
- **對外提供**：`streamMessage`（發一次串流請求，回傳文字增量與工具呼叫事件）與 `getSessionUsage`（本場累計用量與軟上限判定）。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：`@anthropic-ai/sdk`、KeyVault。
- **對應資產與移植**：**新寫**。技能形態沒有等價物（該形態由 Claude Code 宿主供應模型）。

### 3.10 金鑰保管 KeyVault — `packages/app/src/key-vault/`

- **負責**：KeyVault 必須是金鑰明文的唯一持有者：金鑰只活在本模組的閉包裡，iPad 存原生鑰匙圈（Keychain，經 Capacitor 安全儲存外掛），桌機提供 session-only 與 WebCrypto 包裝 localStorage 兩檔。設定金鑰時以最低成本呼叫（haiku 一個 token）驗證有效性，失敗給白話錯誤且不回顯金鑰（FR-17）。全域錯誤與遙測路徑套用遮罩規則（`sk-ant-` 前綴一律塗黑）。
- **不負責**：KeyVault 不發業務請求（只在 ApiClient 發請求當下供應 `x-api-key` 標頭值）、不把金鑰放進 window、React state tree 或任何持久化狀態、不寫 log。
- **對外提供**：`setKey`、`getKey`（僅供 ApiClient 的請求注入路徑取用，取得值不得持久化或記錄）、`validateKey` 與一鍵清除。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：Capacitor 安全儲存外掛（iPad）、WebCrypto 與 localStorage（桌機）；驗證呼叫經 ApiClient 的最低成本通道。
- **對應資產與移植**：**新寫**。技能形態沒有等價物。

### 3.11 語音輸入 VoiceInput — `packages/app/src/voice/` 加 shell 原生外掛

- **負責**：VoiceInput 必須實作按住說話（push-to-talk）：按住期間經 Capacitor 語音辨識外掛（底層 SFSpeechRecognizer，zh-TW 即時逐字）滾出辨識稿，放開後把純文字放進對話輸入框，預設由使用者確認後才送出（FR-20）。辨識失敗與權限被拒都 fail-closed：明講沒聽清楚或引導到系統設定，語音鍵降級隱藏、打字照常可用。桌機退化為 Web Speech（Chrome）或純打字。
- **不負責**：VoiceInput 不直接觸發 AI 呼叫（文字進輸入框等確認）、不做清洗（口述文字進對話前由引擎過 Sanitize，不變式 15）、不做任何語意處理。
- **對外提供**：`startListening` 與 `stopListening`（配辨識稿事件流），以及能力偵測 `isAvailable`（本裝置有沒有可用的語音辨識與麥克風權限，UI 靠它決定顯不顯示麥克風鍵）。簽名見 [03-interfaces](./03-interfaces.md)。
- **依賴**：`@capacitor-community/speech-recognition`（shell 外掛）、ChatPanel（輸出目的地）。
- **對應資產與移植**：**新寫**。技能形態沒有等價物。

### 3.12 UI 元件 — `packages/app/src/ui/`

- **負責**：四個畫面元件。**ChatPanel**（對話面板）必須串流顯示 AI 回覆、承接打字與語音輸入、在 AI 回合中鎖住送出鍵並顯示狀態藥丸、尊重中文組字狀態（isComposing 時 Enter 不送出）。**CanvasHost**（畫布宿主）必須掛載 Excalidraw 元件、把 excalidrawAPI 控制柄交給 SceneBridge、管 pen-only 模式（筆才落墨，手指只平移縮放）與「人動筆 AI 停筆」的中斷訊號。**FileCabinet**（檔案櫃）必須列出卷宗與檔案、以消毒過的 markdown 渲染器呈現內容（防 XSS，不直接 innerHTML）、點圖時請 SceneBridge 把場景載回畫布。**Settings**（設定）必須提供金鑰輸入與測試連線、語音與 pen-only 開關、慣用手與外觀。
- **不負責**：UI 元件不含方法論邏輯（全在 core）、不直接呼叫 Excalidraw API（CanvasHost 只掛載與轉交控制柄）、不碰金鑰明文（Settings 只轉呼叫 KeyVault）。
- **對外提供**：React 元件本身。UI 元件間的事件互動在 v1 以本文第 4 節關係表第 1、2、18、19、20 列的描述為準（送出訊息、語音交付、金鑰設定、載圖請求、中斷訊號），事件的函式簽名於實作時定案，不在 03-interfaces 另立合約。
- **依賴**：DialogueLoopEngine（經 app 組裝層）、SceneBridge、KeyVault、VoiceInput。
- **對應資產與移植**：**新寫**。舊 `viewer/` 的 28 條 e2e 驗收案例翻譯表（[../design-2026-07-10/02-experience.md](../design-2026-07-10/02-experience.md) §7）是驗收清單來源：宿主要補的 14 條落在這些元件與 SceneBridge 上。

## 4. 元件關係表

這段在講什麼：把總覽圖裡的每條箭頭寫成一句完整的話——A 在什麼時機呼叫 B、傳什麼過去、拿什麼回來。

| # | 呼叫方與被呼叫方 | 完整描述 |
|---|---|---|
| 1 | ChatPanel 呼叫 DialogueLoopEngine | 使用者確認送出一則訊息時，ChatPanel 把輸入文字（連同畫布是否有變的提示）交給引擎的 `runTurn`，拿回串流中的回覆文字與回合結果並逐字顯示。 |
| 2 | VoiceInput 交付 ChatPanel | 使用者放開按住說話鍵時，VoiceInput 把辨識出的純文字放進 ChatPanel 的輸入框等待確認，不觸發任何 AI 呼叫。 |
| 3 | DialogueLoopEngine 呼叫 Sanitize | 每回合第一步，引擎把使用者文字（打字或語音轉出）交給 `sanitize`，拿回截斷清洗後的文字與注入旗標。 |
| 4 | DialogueLoopEngine 呼叫 SceneBridge（讀回） | 回合開始且畫布自上輪有變時，引擎請 SceneBridge 執行 `readScene` 取得當前 SceneDigest，再以 `diffScene` 與 SessionState 裡的上一輪快照比對，拿回描述「人改了什麼」的 SceneDelta。 |
| 5 | SceneBridge 呼叫 Sanitize | `readScene` 走訪場景元素時，把每段元素文字先交給 `sanitize`，命中注入樣式就在 SceneDigest 對應條目打上 `injection_suspect` 旗標。 |
| 6 | DialogueLoopEngine 呼叫 StageGuide | 組裝系統提示時，引擎以當前階段名呼叫 `loadGuide` 拿回 goal、notGoals 與 hardRails；模型生成問句失敗時改呼叫 `fallbackQuestion` 拿保底問句。 |
| 7 | DialogueLoopEngine 呼叫 ApiClient | 感知與起草兩種時機，引擎把組裝好的系統提示、對話脈絡與該輪要掛的工具清單交給 `streamMessage`，拿回文字增量與工具呼叫事件（`report_signals` 訊號或 `emit_diagram` 草稿）的事件流。 |
| 8 | DialogueLoopEngine 呼叫 Validate | 收到 `report_signals` 訊號或 `emit_diagram` 草稿時，引擎逐筆交給 `validate` 過對應 schema；驗不過就 fail-closed 退保底（訊號驗不過整輪退 fallback 問句，草稿驗不過改貼文字表格）。 |
| 9 | DialogueLoopEngine 呼叫 ChallengeGate | 「判斷」步生成問句之前，引擎把本輪風險等級與 SessionState 的 challengeConsent 交給 `shouldChallenge`，拿回本輪可否放行一條質詰的判定。 |
| 10 | DialogueLoopEngine 呼叫 Router | 三軸成熟度皆達 0.7 時，引擎把通過驗證的感知訊號交給 `route` 查規則表，拿回剛好一張主圖與至多兩張備案的目錄條目。 |
| 11 | DialogueLoopEngine 呼叫 DisciplineChecker（內部） | 模型回話成形後送顯示前，引擎用紀律檢查器機械檢查一輪至多一問、無模式宣告禁語、單輪圖名不超過三個；可機械判定的違規當場攔下並要求模型重寫該句，其餘記 log 供驗收抽查。 |
| 12 | DialogueLoopEngine 呼叫 SceneBridge（上畫） | 起草輪拿到通過驗證的草稿後，一張圖的首版草稿由引擎交給 `importMermaid`（五種原生圖型的 Mermaid 原文）或 `applySkeleton` 直畫（其餘圖型的 skeleton 元素）；之後跨輪更新既有圖一律把帶語意鍵的 skeleton 交給 `applySkeleton` 走 upsert，同一輪內的續畫與重畫則整批替換。SceneBridge 分批送進畫布讓人看著圖長出來。 |
| 13 | SceneBridge 呼叫 Excalidraw（經 CanvasHost） | SceneBridge 透過 CanvasHost 交出的 excalidrawAPI 控制柄呼叫 `updateScene` 上畫、`getSceneElements` 讀回、官方匯出函式出 SVG 與 PNG；這是全 repo 唯一的 Excalidraw API 接觸點。 |
| 14 | DialogueLoopEngine 呼叫 DossierWriter | 「產圖寫卷宗」步，引擎把卡片、DiagramEntry、敘事段與本輪 SessionState（含場景快照與 challengeConsent）交給 `validatePlan` 全部驗證，再以 `renderIntentMd`、`renderArchitectureMd` 與 `renderReadme` 三個渲染純函式產出檔案內容。 |
| 15 | DossierWriter（core）交付檔案系統轉接層 | core 純函式產出「哪些檔、什麼內容」的清單後，app 側轉接層以 `commitPlan` 用 Capacitor Filesystem 一次寫進文件沙盒；任一筆失敗整批不落。 |
| 16 | DossierWriter 呼叫 SceneBridge | 落盤含圖的條目時，寫入計畫向 SceneBridge 要 `exportScene` 的 SVG（選配 PNG），與場景 JSON 同批寫入 `diagrams/`。 |
| 17 | ApiClient 呼叫 KeyVault | 每次發請求當下，ApiClient 向 KeyVault 取金鑰注入 `x-api-key` 標頭；取得的值只活在該次請求，不進任何持久化狀態或 log。 |
| 18 | Settings 呼叫 KeyVault | 使用者貼上金鑰按測試連線時，Settings 呼叫 `setKey` 與 `validateKey`，拿回白話化的驗證結果（成功、金鑰不對、沒網路、額度不足四種話術）顯示。 |
| 19 | FileCabinet 呼叫 SceneBridge | 使用者在檔案櫃點某張圖時，FileCabinet 請 SceneBridge 把該圖的場景檔載進畫布，畫面跳回主畫面繼續編輯。 |
| 20 | CanvasHost 通知 DialogueLoopEngine | 使用者筆尖落在畫布上而 AI 正在上畫時，CanvasHost 發出中斷訊號，引擎停止本輪剩餘的上畫批次並在對話照實補一句畫到哪裡停了。 |

## 5. 兩形態共用策略

這段在講什麼：app（TypeScript）與 Claude Code 技能（Python）是同一套方法論的兩個消費端，靠一個共用資料目錄避免長出兩套真相（轉寫自 [../design-2026-07-10/03-architecture.md](../design-2026-07-10/03-architecture.md) §7）。

**`assets/` 目錄的內容物**（單一真相，全部是版本化 JSON 與文字檔）：

| 內容 | 說明 |
|---|---|
| `catalog.json` | 23 張圖型的目錄，路由與卷宗驗證都對它查 catalogId。 |
| `router-rules.json` | 決定性路由的規則表，含 FR-43 新增的「進入架構半且無脈絡圖就出 c4-context」一條。 |
| `stage-guides/` | 六階段十三版的引導檔，含 FR-38 回頭改規則的引導句；FR-37 收場總結回合併入 ops 階段引導的收場段，不新增第七個階段。 |
| `diagram-guides/` | 各圖型的起草指引，含 FR-40 標題與圖例規則、FR-41 時序圖失敗分支指示。 |
| `schemas/` | 六份 schema：session、card、catalog、stage-guide、scene-digest、skeleton-draft。 |
| `prompts/` | 兩個子代理提示（種子抽取 seed-extractor、一致性檢查 dossier-checker），從 `.claude/agents/` 移入同源共用。 |

**兩個消費端的規則**，每條都是必須遵守的紀律：

1. Python（`src/jarvis/`）與 TypeScript（`packages/core/`）都**只讀** `assets/`，不各留副本；改規則只改 JSON，兩邊同時生效。
2. 邏輯層存在兩份實作，但**既有 pytest 的輸入輸出對就是 TS 版的規格**——直譯模組的測資平移成 Vitest 案例，TS 版必須通過等價測試集才算移植完成。
3. 卡片 schema 的新選填欄位（`howToVerify` 與 `doneLooksLike`）向後相容，舊卷宗不受影響；Python 技能形態的寫入器必須同步認得新欄位。
4. 子代理提示兩形態同源：技能形態照舊以 subagent 執行，app 形態換成背景 API 呼叫且繼承 ADR-8 的全部約束——輸出先收斂成一條再過挑戰閘門節流，輸入仍走 Sanitize 通道。提示內容隨 diagrams 欄位改形（sceneFile、exports、mermaidDraft）更新。
5. 技能形態凍結在「續用不加功能」：`mcp_server.py` 的三個工具（propose_diagram、continue_dialogue、format_diagram）續供 Claude Code 使用，不移植也不擴充。
6. 卷宗互通的界線：技能形態內 `.mmd` 仍是該形態的圖真相（形態內自洽）；跨形態 v1 只承諾單向遷移——`.mmd` 卷宗第一次在 app 開啟時一次性轉入場景 JSON，之後以場景 JSON 為準、不回寫 `.mmd`；雙向即時互通明確列 v2。

卷宗 v2 目錄樹與 DiagramEntry 的欄位正典，權威版在 [../design-2026-07-10/03-architecture.md](../design-2026-07-10/03-architecture.md) §5，本文不重複維護；一句話版本是：每張圖一個場景檔（`diagrams/*.scene.json`）當編輯真相，旁邊躺同步匯出的 SVG 與留檔追溯用的 Mermaid 草稿，`.design/session.json` 存跨輪機器狀態。

## 6. monorepo 目錄樹

這段在講什麼：整個 repo 的目錄佈局，每個目錄一句話職責。

```
jarvis/
├── assets/                        # 兩形態共用的版本化資料資產（見 §5）
├── packages/
│   ├── core/                      # TypeScript 方法論核心，純邏輯、可在 Node 跑測試
│   │   └── src/
│   │       ├── engine/            # 對話迴圈引擎 DialogueLoopEngine（含 DisciplineChecker）
│   │       ├── router.ts          # 決定性路由器 Router
│   │       ├── stageGuide.ts      # 階段引導 StageGuide
│   │       ├── challengeGate.ts   # 質詰閘門 ChallengeGate
│   │       ├── sanitize.ts        # 清洗通道 Sanitize
│   │       ├── validate.ts        # schema 驗證 Validate（ajv）
│   │       └── dossier/           # 卷宗寫入器的驗證與渲染純函式
│   ├── app/                       # React 加 Excalidraw 的 web app，依賴 core
│   │   └── src/
│   │       ├── scene-bridge/      # 場景協作層 SceneBridge（Excalidraw 唯一 import 點）
│   │       ├── api-client/        # AI 呼叫層 ApiClient（官方 SDK 包裝與費用護欄）
│   │       ├── key-vault/         # 金鑰保管 KeyVault（金鑰明文唯一持有者）
│   │       ├── voice/             # 語音輸入 VoiceInput（按住說話）
│   │       └── ui/                # ChatPanel、CanvasHost、FileCabinet、Settings
│   └── shell/                     # Capacitor 原生殼（ios 與 android 專案、原生外掛設定）
├── src/jarvis/                    # 既有 Python：技能形態續用（SKILL.md、腳本、mcp_server），改讀 assets/
├── spec/                          # 正式規格，實作與文件衝突時的唯一權威
├── docs/                          # 說明與設計文件（本文件包住在 docs/devplan-app-v1/）
├── examples/                      # 範例卷宗（expense-app 是貫穿例與感知品質驗收的標準答案集）
└── tests/                         # 既有 pytest 與 e2e；TS 側測試住在各 package 內
```

一條收尾的紀律：目錄歸屬就是依賴方向的宣告——`packages/core` 不得 import `packages/app` 的任何東西，`packages/app/src/scene-bridge/` 以外不得 import Excalidraw（2026-07-10 拍板釐清：以此嚴格口徑為準，CanvasHost 需要的畫布元件由 scene-bridge 轉出取得），`packages/app/src/key-vault/` 以外不得出現金鑰明文。違反其中任何一條都是架構錯誤，列入 no-bypass 架構測試的斷言範圍。
