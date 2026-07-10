# 開發文件 06：任務清單（tasks）

## 1. 白話導讀與使用方式

這份文件把整個 jarvis app v1 的開發工作切成一張一張可以獨立領走的任務卡。任何新的工作階段（session）不需要看過任何對話紀錄：挑一張狀態是「待做」且依賴都已完成的卡，讀它「輸入」欄列出的文件段落，就能開工；做到什麼程度算完成，全寫在該卡的「驗收」欄，判準都是可執行或可檢查的具體條件。

任務分成五個波次（Wave，一批可以一起推進的工作），對應 [01-goals 第 8 章](./01-goals.md) 的四週計畫：Wave 0 是開工前的地基（拍板、規格回寫、腳手架），Wave 1 對應第 1 週（真機驗證與發版前置物），Wave 2 對應第 2 週（方法論核心移植與對話引擎），Wave 3 對應第 2 週後半到第 3 週（畫布協作、卷宗、UI 與金鑰），Wave 4 對應第 4 週（語音、發版、最終驗收）。

使用紀律有三條。第一，動工前把該卡狀態改成「進行中」，完成後改成「完成」並在卡末附上驗收證據（測試輸出、截圖或決策紀錄連結）——先驗證、再宣稱。第二，功能需求編號（FR-1 到 FR-43）一律指 [01-goals 第 5 章](./01-goals.md) 的唯一完整清單；e2e 條目編號一律指 [設計文件 02 第 7 節](../design-2026-07-10/02-experience.md) 的 28 條驗收翻譯表。第三，實作與文件衝突時以 `spec/` 為準；本清單與 01 到 05 號文件衝突時，以該五份為準並回報修正本檔。

執行者分級沿用 [專案 CLAUDE.md 的 subagent 分工原則](../../CLAUDE.md)：機械性的移植與大量小顆粒工作交給 subagent（sonnet 級）；跨模組整合、架構決策、對談口吻這些產品靈魂由主 agent 親做；每張卡完成後都要走「實作、code-reviewer 審查、修 CRITICAL 與 HIGH」的固定流程，經使用者同意才 commit。

## 2. 任務總覽表

| 波次 | 編號 | 任務名稱 | 依賴 | 狀態 |
|---|---|---|---|---|
| Wave 0 | T-01 | ADR-12、13、14 正式拍板 | 無 | 完成 |
| Wave 0 | T-02 | spec 回寫（09、10、05、07、08、11） | T-01 | 完成 |
| Wave 0 | T-03 | monorepo 腳手架 | T-01 | 完成 |
| Wave 0 | T-04 | assets/ 搬遷與兩份新 schema | T-03 | 完成 |
| Wave 1 | T-05 | spike 載體：Capacitor 殼、Excalidraw、pen-only 兩案 | T-03 | 待做 |
| Wave 1 | T-06 | Pencil 手感六判準真機驗證（go/no-go） | T-05 | 待做 |
| Wave 1 | T-07 | WKWebView 內 SSE 與工具呼叫煙霧測試 | T-05 | 待做 |
| Wave 1 | T-08 | 發版前置物（憑證、隱私頁、內部測試員） | 無 | 待做 |
| Wave 2 | T-09 | Router 直譯移植（17 條測資） | T-04 | 完成 |
| Wave 2 | T-10 | ChallengeGate 直譯移植（23 條測資） | T-03 | 完成 |
| Wave 2 | T-11 | Sanitize 直譯移植（58 條測資與 no-bypass） | T-03 | 完成 |
| Wave 2 | T-12 | StageGuide 移植（12 條測資） | T-04、T-13 | 完成 |
| Wave 2 | T-13 | Validate 重寫（ajv、六份 schema） | T-04 | 完成 |
| Wave 2 | T-14 | ApiClient 串流與工具呼叫層 | T-03、T-07 | 待做 |
| Wave 2 | T-15 | DialogueLoopEngine、DisciplineChecker 與提示配方 | T-09 到 T-14 | 待做 |
| Wave 2 | T-16 | 感知品質驗收（expense-app golden set） | T-15 | 待做 |
| Wave 2 | T-31 | 技能形態反寫引擎退役（2026-07-10 拍板新增） | T-01 | 完成 |
| Wave 3 | T-17 | SceneBridge 場景協作層 | T-06、T-11、T-13 | 待做 |
| Wave 3 | T-18 | DossierWriter 移植（38 條測資）與落盤轉接層 | T-13、T-17 | 待做 |
| Wave 3 | T-19 | 04 補遺資料層落地（assets 側七項與 Python 同步） | T-04 | 待做 |
| Wave 3 | T-20 | KeyVault 與四道費用護欄 | T-14 | 待做 |
| Wave 3 | T-21 | ChatPanel 對話面板 | T-15 | 待做 |
| Wave 3 | T-22 | CanvasHost 畫布宿主 | T-05、T-17 | 待做 |
| Wave 3 | T-23 | FileCabinet 檔案櫃 | T-17、T-18 | 待做 |
| Wave 3 | T-24 | Settings 設定頁 | T-20 | 待做 |
| Wave 3 | T-25 | e2e 宿主要補 14 條 | T-20 到 T-24 | 待做 |
| Wave 3 | T-26 | .mmd 舊卷宗單向遷移 | T-17、T-23 | 待做 |
| Wave 4 | T-27 | VoiceInput 按住說話 | T-21 | 待做 |
| Wave 4 | T-28 | release checklist 執行 | Wave 3 全部 | 待做 |
| Wave 4 | T-29 | TestFlight 發版 | T-08、T-28 | 待做 |
| Wave 4 | T-30 | 自我狗糧最終驗收 | T-27、T-29 | 待做 |

## 3. Wave 0：開工前的地基

這一波在講：repo 的最高規則是「spec/ 是唯一權威」，所以先把三條方向性決定正式拍板、把結論回寫進規格，再搭好 monorepo 的骨架與共用資料倉庫，實作才不會跑在草稿上。

### T-01 ADR-12、13、14 正式拍板

- **做什麼**：主 agent 必須陪產品擁有者逐份確認三份 ADR 草稿（ADR-12 場景 JSON 真相源、ADR-13 獨立 app 加 BYOK 加 Capacitor、ADR-14 畫布採用 Excalidraw），把狀態從「草稿——待拍板」改為已拍板並記拍板日期。不做：不在拍板前動任何實作。
- **輸入**：[01-goals 第 9 章](./01-goals.md)（決策狀態聲明）、`docs/design-2026-07-10/adr-drafts/` 三份全文（各自的「定稿時的同步動作」段是 T-02 的工單來源）。
- **交付物**：三份 ADR 的狀態行更新，加一筆 `docs/decisions/` 決策紀錄。
- **驗收**：三份 ADR 都有「已拍板」狀態與日期；拍板結果若與草稿方向不同，已依 [01-goals 第 9 章](./01-goals.md) 評估對 FR 清單的衝擊並記錄（支撐 FR-24 場景真相、FR-16 BYOK、FR-14 畫布內建行為的前提）。
- **依賴**：無。
- **執行者**：主 agent（拍板者是產品擁有者）。
- **驗收證據（2026-07-10 完成）**：三份 ADR 狀態行均已改為「已拍板（2026-07-10）」；拍板紀錄見 [docs/decisions/2026-07-10-adr-12-13-14-ratification.md](../decisions/2026-07-10-adr-12-13-14-ratification.md)。拍板前經十代理交叉檢查，查證屬實的兩條矛盾（FR-19 優先級、「已備妥退路」表述）已隨拍板一併裁決並修正文件；拍板結果與草稿方向的唯一差異是 ADR-12 適用範圍擴大為「全形態一步到位」，對 FR 清單的衝擊評估：FR 條文不變，但新增技能形態反寫引擎退役工作（新立 T-31），FR-19 拆分優先級、FR-24 收緊措辭已改入 01-goals。

### T-02 spec 回寫

- **做什麼**：系統的正式規格必須反映三條新 ADR。要動的章節：`spec/09-architecture-decisions.md` 併入 ADR-12、13、14 三條新條目，並在舊條目加互相註記（ADR-2 與 ADR-11 標「已被 ADR-12 取代」、ADR-7 與 ADR-8 標「適用範圍調整——技能形態照舊，app 形態見 ADR-13」）；`spec/10-quality-requirements.md` 改版不變式 2、13、14 與驗收測試 6、8、9 及 P2.5 退出條件（依 ADR-12 後果段）；`spec/05` 與 `spec/07`（建構與部署視圖）補 monorepo 佈局與兩種出貨形態；`spec/08-crosscutting-concepts.md` 的資料模型補卷宗 v2 目錄樹、DiagramEntry 與六份 schema；`spec/11` 補 tldraw 與 PencilKit 兩條備案的代價與決策時限（依 ADR-14）。另依 2026-07-10 拍板擴充（詳見三份 ADR 的同步動作段與拍板決策紀錄第 6 條）：spec/02（C-1、C-1a 適用範圍註記與 C-4 檢視器敘述）、spec/03、spec/04、spec/06、spec/12、spec/README、spec/open-questions 中以「Mermaid 真相源／自建檢視器／幾何對位」為現行事實的敘述逐處改寫或加註；spec/09 的 ADR-3 加「已被 ADR-12 修訂」狀態行；四道費用護欄與截圖通道護欄回寫成 spec 正式條文；專案 CLAUDE.md 的禁止事項與「幾何對位」字樣同步改寫；devplan 與設計文件指向 ADR 草稿檔的「權威定義」連結改指 spec/09。不做：不改動與轉向無關的規格內容。
- **輸入**：三份 ADR 的「定稿時的同步動作」段（拍板時已補齊）、[拍板決策紀錄](../decisions/2026-07-10-adr-12-13-14-ratification.md)、[04-data 全文](./04-data.md)、[02-components §5、§6](./02-components.md)、既有 `spec/08`、`spec/10`。
- **交付物**：上列 spec 檔案的修訂。
- **驗收**：三份 ADR 列出的同步動作逐項完成；spec/10 的不變式清單無自相矛盾（近似判準與 FR-11 的保底鏈同句）；FR-24、FR-26、FR-28 在 spec 內都有對應條文。
- **依賴**：T-01。
- **執行者**：主 agent（spec 解讀是主 agent 職責），細部文字修訂可派 doc-updater（haiku 級）。
- **驗收證據（2026-07-10 完成）**：七個回寫代理依拍板時補齊的工單平行改版 spec/ 十四檔與專案 CLAUDE.md（spec/09 併入 ADR-12、13、14 三條新條目且 ADR-2、3、7、8、11 均有互相註記；spec/10 不變式 2、13、14 與驗收 6、8、9、P2.5 改版；spec/08 新增 §8.5 截圖護欄、§8.6 四道費用護欄正式條文與 §8.9 資料模型 v2 整節；spec/05 §5.4.1 與 spec/07 §7.5 補 app 形態）。兩個查證員逐項核對後掃出 16 處殘留（7 HIGH、4 MEDIUM、5 LOW），已由修繕代理全數處理；主 agent 抽查確認：全 repo 已無「將回寫／建議案」未來式殘留，spec/09 新條目與拍板紀錄逐項一致，spec/10 不變式清單無自相矛盾（近似判準與保底鏈同句），FR-24（spec/09 ADR-12＋spec/08 §8.9.1–8.9.2）、FR-26（spec/08 §8.8＋不變式 7）、FR-28（spec/09 ADR-13 後果＋spec/07 §7.5＋spec/05 §5.4.1）皆有對應條文。

### T-03 monorepo 腳手架

- **做什麼**：系統必須長出 [02-components §6](./02-components.md) 的目錄佈局：`packages/core`（TypeScript 方法論核心，Node 可跑測試）、`packages/app`（React 18 加 Vite）、`packages/shell`（Capacitor 7 的 ios 專案）。同時建立三條架構紀律的自動防線（lint 或架構測試）：core 不得 import app、Excalidraw 只准在 `packages/app/src/scene-bridge/` import、金鑰明文只准出現在 `packages/app/src/key-vault/`。不做：不在此卡實作任何業務模組。
- **輸入**：[02-components §2、§6](./02-components.md)、[設計文件 03 §9 技術選型細目](../design-2026-07-10/03-architecture.md)（React 18、Vite、Vitest、Playwright、Capacitor 7 的一句理由各在此）。
- **交付物**：`packages/` 三個套件的可建置骨架、根目錄 workspace 設定、lint 與架構測試設定檔。
- **驗收**：`npm run build` 與 `npm test` 在三個套件全部可跑（空測試綠）；三條依賴方向紀律的違例能被 lint 或測試擋下（各寫一個故意違規的案例證明會紅）；佈局與 [02-components §6](./02-components.md) 一字不差（支撐 FR-28 的雙形態共用前提）。
- **依賴**：T-01。
- **執行者**：subagent（sonnet 級），主 agent 驗收目錄與紀律設定。
- **驗收證據（2026-07-10 完成）**：主 agent 親測根目錄 `npm run build` 三套件全部建置成功（app 有 Vite 實際打包產物 dist/）、`npm test` 全綠（三套件空測試 3 條＋架構紀律測試 20 條）；三條依賴紀律各有「故意違規會紅」的 fixture 案例，且照 TDD 留有先紅後綠紀錄；目錄樹與 02-components §6 逐項對照一致。code-reviewer 審查 0 CRITICAL、1 HIGH、3 MEDIUM——HIGH（import 偵測漏動態載入與副作用寫法）與 3 條 MEDIUM（註解誤報、sk-ant- 字面量偵測、shell 註解與事實不符）均已修復並補 9 條測試。附註：iOS 原生專案骨架已於 Windows 生成（cap add ios 已執行、勿重跑），pod install 與 Xcode 編譯驗證待 macOS 環境（T-05 前置）；tsconfig 不含 test/ 的型別檢查列為已知 LOW 待辦。

### T-04 assets/ 搬遷與兩份新 schema

- **做什麼**：系統必須建立兩形態共用的 `assets/` 目錄：自 `src/jarvis/` 搬入 catalog.json、router-rules.json、stage-guides/、diagram-guides/ 與四份既有 schema（session、card、catalog、stage-guide），自 `.claude/agents/` 移入兩份子代理提示到 `assets/prompts/`；依 [04-data §3.4 與 §3.5](./04-data.md) 的正典新立 scene-digest 與 skeleton-draft 兩份 schema；`anchored-gesture.schema.json` 退役不搬。Python 技能形態改為只讀 `assets/`，不留副本。不做：不在此卡改資產內容（內容改版是 T-19）。
- **輸入**：[02-components §5](./02-components.md)、[04-data §3.4、§3.5、§4](./04-data.md)、`src/jarvis/schemas/` 現況。
- **交付物**：`assets/` 全目錄、六份 schema、Python 側讀取路徑修改。
- **驗收**：既有 pytest 全綠（Python 改讀 assets/ 後零行為變化）；六份 schema 都能被 ajv 以 draft 2020-12 編譯通過；repo 內不存在同一份資料資產的第二副本（FR-28）。
- **依賴**：T-03。
- **執行者**：subagent（sonnet 級）。
- **驗收證據（2026-07-10 完成）**：三項驗收主 agent 親測——pytest `708 passed, 1 skipped`（跳過為搬遷前既有的條件跳過）；六份 schema 經 ajv draft 2020-12 編譯 6/6 通過（`npm run validate:schemas`，僅關 strictRequired 一條 lint、理由經審查認可）；`src/jarvis/` 下僅剩 anchored-gesture.schema.json（留待 T-31），無資料資產副本。實作者主動修正「測試綠但部署會壞」的路徑陷阱：新增 `asset_paths.py` 向上搜尋定位器、install-skill 兩腳本改為連 assets/ 一起佈署，並對佈署副本做端到端煙霧測試。code-reviewer 判定 WARNING（0 CRITICAL、1 HIGH、1 MEDIUM、2 LOW）：HIGH（SKILL.md 兩處仍指 `$SKILL/data/diagram-guides/`，畫圖流程會讀檔失敗）與 MEDIUM（spec/README 對應表四條舊路徑）已由主 agent 修正並重佈署驗證；兩條 LOW 列為後續待辦——assets/prompts/ 與 .claude/agents/ 的同步無自動防線（建議 T-19 時補輕量比對）、asset_paths.py 退回猜測層數 off-by-one（僅影響異常訊息可讀性，fail-closed 行為已實測正確）。

這一波在講：整個計畫的成敗閘門是「Apple Pencil 在真 iPad 上畫起來順不順手」，第 1 週集中火力驗證它，順便把發版要用的行政前置物備齊，其他一切都排在後面。

### T-05 spike 載體：Capacitor 殼、Excalidraw、pen-only 兩案

- **做什麼**：系統必須在 `packages/shell` 裝出一個可跑真 iPad 的最小 app：掛載 `@excalidraw/excalidraw`（0.18.x，鎖小版號），並把 pen-only 模式（只有筆落墨、手指只平移縮放）的兩個候選方案都做出來供測試矩陣比較——方案 a 用 Excalidraw 內建 penMode，方案 b 由宿主在 capture 階段攔截 pointerType 不是 pen 的落墨事件並放行多指手勢。不做：不接對話、不接 AI。
- **輸入**：[設計文件 03 §10 風險 1](../design-2026-07-10/03-architecture.md)（兩案的定義與互搶警告）、[ADR-14 後果段](../design-2026-07-10/adr-drafts/adr-canvas-excalidraw.md)、[01-goals 第 8 章第 1 週閘門](./01-goals.md)。
- **交付物**：可安裝真機的 spike build、兩案的切換開關、測試矩陣紀錄文件（`docs/devplan-app-v1/spike-notes.md`，事後歸檔）。
- **驗收**：真 iPad 裝機成功；兩案各自完成測試矩陣（防手掌、雙指縮放、跟手感三項的並排紀錄）並寫下擇一結論與理由（FR-13）；擇一結論由產品擁有者親自簽核（2026-07-10 拍板）。
- **依賴**：T-03。
- **執行者**：主 agent（原生整合），真機操作由產品擁有者。

### T-06 Pencil 手感六判準真機驗證（go/no-go）

- **做什麼**：產品擁有者必須在真 iPad 上親手畫十分鐘，逐項判定 [01-goals 第 8 章](./01-goals.md) 的六條：防手掌誤觸零筆跡、雙指操作二十次零誤畫、跟手感可接受（含低電量重測）、座標準確、綁定體驗成立、8 條「內建即滿足」e2e 真機回歸。不做：不過就不硬拗——任一前五項不過，三天內依 ADR-14 備案段拍板退路並記決策紀錄。
- **輸入**：[01-goals 第 8 章第 1 週閘門](./01-goals.md)（六判準逐字）、[設計文件 02 §7](../design-2026-07-10/02-experience.md) 的 8 條內建即滿足清單（e2e 第 1、2、7、11、16、19、20、24 條）。
- **交付物**：六判準逐項結果紀錄；go 或 no-go 的決策紀錄。
- **驗收**：六項各有「過或不過」的當場判定與證據（FR-13、FR-14、FR-15）；no-go 時有三天內的退路決策紀錄。
- **依賴**：T-05。
- **執行者**：產品擁有者親測，主 agent 記錄與跟進。

### T-07 WKWebView 內 SSE 與工具呼叫煙霧測試

- **做什麼**：系統必須在真機 Capacitor 殼內，用測試金鑰經官方 `@anthropic-ai/sdk`（開 dangerouslyAllowBrowser）直連 api.anthropic.com，跑通一次 SSE 串流加一次工具呼叫，確認 CapacitorHttp 設定不攔截該網域、`capacitor://localhost` origin 下 CORS 行為正常。不做：不寫正式 ApiClient（那是 T-14），本卡是半天量級的煙霧測試（smoke test，先確認地基不塌的粗測）。
- **輸入**：[設計文件 03 §10 風險 2](../design-2026-07-10/03-architecture.md)（坑的明細）、[03-interfaces §4.2](./03-interfaces.md)。
- **交付物**：煙霧測試腳本與結果紀錄（含必要的 Capacitor 設定修改）。
- **驗收**：真機上串流逐字收到文字增量且工具呼叫的 input JSON 完整拼裝成功（FR-18 的前提驗證）；發現的設定要求已寫進 shell 設定檔並註解原因。
- **依賴**：T-05。
- **執行者**：主 agent。

### T-08 發版前置物

- **做什麼**：產品擁有者必須備妥第 4 週發版的行政前置物：Apple 開發者帳號與簽署憑證就緒、TestFlight 需要的隱私政策頁面上線、預定裝機的非開發成員加入 App Store Connect 團隊（內部測試員路徑免 Beta 審查）。不做：不上正式 App Store。
- **輸入**：[01-goals 第 8 章](./01-goals.md) 第 1 週前置物段與發版檢查清單骨架、[設計補遺 04 第三節](../design-2026-07-10/04-gap-rulings-addendum.md)。
- **交付物**：憑證設定、隱私政策頁 URL、測試員名單。
- **驗收**：三樣前置物逐項可出示（支撐 [01-goals 第 8 章](./01-goals.md) 第 4 週閘門「TestFlight 內測版發出」，即第 3 章宣告 10）；隱私頁內容與 FR-16 的隱私承諾（金鑰只存本機、只送官方）一致。
- **依賴**：無（可與其他卡並行）。
- **執行者**：產品擁有者，文案由 subagent（haiku 級）代擬。

## 5. Wave 2：第 2 週，方法論核心移植與對話引擎

這一波在講：把五個與畫布無關的決定性模組（純函式，同輸入必同輸出）從 Python 直譯成 TypeScript——既有 pytest 測資就是規格——再新寫對話迴圈引擎把它們串起來。五個移植模組互相獨立，一律平行派工。

### T-09 Router 直譯移植（17 條測資）

- **做什麼**：系統必須把決定性路由器從 `src/jarvis/router.py` 逐行直譯成 `packages/core/src/router.ts`：拿感知訊號查規則表，回剛好一張主圖加至多兩張備案，first-match，查無命中丟 NoRouteError。不做：不重新設計規則格式、不讓模型參與選圖（ADR-1）。
- **輸入**：[03-interfaces §3.1](./03-interfaces.md)、[02-components §3.2](./02-components.md)、`src/jarvis/router.py` 與其 pytest。
- **交付物**：`packages/core/src/router.ts` 與 Vitest 測試。
- **驗收**：17 條 pytest 測資平移成 Vitest 且全綠、兩邊期望值相同（FR-7、FR-8）；回傳深拷貝不改輸入；三種錯誤（SchemaValidationError、RouterRuleError、NoRouteError）各有案例。
- **依賴**：T-04。
- **執行者**：subagent（sonnet 級，機械直譯）。
- **驗收證據（2026-07-10 完成）**：`packages/core/src/router.ts` 與測試落地，Vitest 21 條全綠（主 agent 親測 core 整包 164 條全綠）。17 條 pytest 中 13 條行為測資逐條平移且期望值一致（審查員 13 條全比對）、4 條 CLI 測試豁免（其中 phase 非法一條改寫為直接單元測試）；另加 8 條新測試（SchemaValidationError 五案例、不改輸入三案例）。深拷貝用 structuredClone、與 Python deepcopy 語意等價（審查實測驗證）。最小版 signal 驗證逐字對照 session.schema.json 無抄錯，檔頭有 T-13 整合點註解。code-reviewer 判定 APPROVE（0 CRITICAL/HIGH）；1 MEDIUM（規則缺 when 欄位炸 TypeError 而非 RouterRuleError）已併入 T-13 的 router 銜接工作一起修，1 LOW（validateSignal 64 行超過 50 行慣例）列為選擇性重構。

### T-10 ChallengeGate 直譯移植（23 條測資）

- **做什麼**：系統必須把質詰閘門從 `src/jarvis/challenge_gate.py` 直譯成 `packages/core/src/challengeGate.ts`：零 IO 純函式，低風險不質詰、中風險改取捨問句、高風險且本輪未質詰過才放行。不做：不在本函式保存狀態（challengeConsent 由引擎持有）。
- **輸入**：[03-interfaces §3.3](./03-interfaces.md)、[02-components §3.4](./02-components.md)、`src/jarvis/challenge_gate.py` 與其 pytest。
- **交付物**：`packages/core/src/challengeGate.ts` 與 Vitest 測試。
- **驗收**：23 條測資平移全綠（FR-5）；severity 非法值丟 GateError 且引擎方向約定（接住即不質詰）寫進測試。
- **依賴**：T-03。
- **執行者**：subagent（sonnet 級，半天量級）。
- **驗收證據（2026-07-10 完成）**：`packages/core/src/challengeGate.ts` 與測試落地；卡片預估「23 條」實測校正——Python 版 pytest 收集 35 條，其中 10 條是 CLI 測試（TS 版為零 IO 純函式、無 CLI 介面，經審查認定豁免合理），25 條行為測資全數平移且期望值逐字一致，另加 2 條「引擎接住 GateError 即不質詰」約定測試，共 27 條 Vitest 全綠（主 agent 親測 28/28 含 smoke）。TDD 有先紅後綠紀錄（對空殼 18/27 斷言失敗）。code-reviewer 判定 APPROVE（0 CRITICAL/HIGH、1 MEDIUM——例外訊息合法值排序與 Python 不同，已修：`[...VALID_SEVERITIES].sort()`，修後重跑全綠）。strict 型別檢查零錯誤。

### T-11 Sanitize 直譯移植（58 條測資與 no-bypass）

- **做什麼**：系統必須把清洗通道從 `src/jarvis/sanitize.py` 直譯成 `packages/core/src/sanitize.ts`：截 8000 字元、清控制與零寬字元、約 30 條注入樣式打旗標（標旗不消音），Python 的 regex 方言（如行內 `(?-i:...)`）逐條核對 JS 等價寫法。並重寫 no-bypass 架構測試：斷言所有不可信文字入口（打字、語音、貼入長文、場景元素文字、截圖通道前置安檢）都收口在本模組。不做：不做 HTML 消毒（那是 UI 渲染層的事）。
- **輸入**：[03-interfaces §3.4](./03-interfaces.md)、[02-components §3.5](./02-components.md)、`src/jarvis/sanitize.py` 與其 pytest。
- **交付物**：`packages/core/src/sanitize.ts`、Vitest 測試、no-bypass 架構測試。
- **驗收**：58 條測資平移全綠（FR-21、不變式 9）；冪等性有測試（洗兩次等於洗一次）；no-bypass 斷言範圍涵蓋截圖通道。
- **依賴**：T-03。
- **執行者**：subagent（sonnet 級）；因屬安全面，另派 security-reviewer（sonnet 級）複審 regex 對照。
- **驗收證據（2026-07-10 完成）**：`packages/core/src/sanitize.ts` 落地，58 條方法級測資中 50 條行為測資全數平移（8 條 CLI 測試依介面正典豁免）、it.each 展開後 119 個 Vitest 案例全綠（主 agent 親測 core 204 條、arch 35 條全綠）；冪等性測試涵蓋觸發旗標的輸入；no-bypass 架構測試採「登記制＋三態掃描（pending/violation/wired）」且斷言範圍涵蓋截圖通道。regex 方言四處改寫（含 `(?-i:DAN)` 的候選比對改寫與 `.replaceAll` 陷阱）均有對照說明。code-reviewer 判定 WARNING→已修：HIGH（no-bypass 對函式改名無防呆）改為 *_SCAFFOLD 結構特徵偵測並加回歸測試；MEDIUM（DAN 迴圈必要性無測試佐證）補迴歸測試。security-reviewer 逐條實測：29 條樣式兩語言逐字符相符、ReDoS 全排除（對抗式輸入實測毫秒級）、DAN 五組邊界案例等價；兩條揭露缺口（`\b` 的 CJK 語意差異——JS 較寬偏安全、8000 字填充逃逸——設計代價）已寫入已知限制清單並加測試鎖行為。後續待辦：Python 測資檔內嵌 U+200B 改顯式組字串（LOW，待 T-31 收工後處理）。

### T-12 StageGuide 移植（12 條測資）

- **做什麼**：系統必須把階段引導從 `src/jarvis/stage_guide.py` 移植成 `packages/core/src/stageGuide.ts`：介面照搬，IO 層從檔案掃描換成打包進 app 的靜態資源載入；載入即過 schema 驗證；`fallbackQuestion` 回題庫第一條當保底。不做：不判斷現在是哪個階段、不生成問句。
- **輸入**：[03-interfaces §3.2](./03-interfaces.md)、[02-components §3.3](./02-components.md)、`src/jarvis/stage_guide.py` 與其 pytest。
- **交付物**：`packages/core/src/stageGuide.ts` 與 Vitest 測試。
- **驗收**：12 條測資平移全綠（FR-2）；stage 不存在丟 StageGuideNotFoundError、schema 不合丟 SchemaValidationError，都不拿舊 guide 湊合。
- **依賴**：T-04、T-13。
- **執行者**：subagent（sonnet 級）。
- **驗收證據（2026-07-10 完成）**：`packages/core/src/stageGuide.ts` 落地，12 條 pytest 中 8 條行為測資平移＋1 條新增 schema 不合案例＝9 條 Vitest 全綠（4 條 CLI 依慣例豁免）；主 agent 親測 core 整包 213 條全綠。載入即過共用 validate、SchemaValidationError 自 validate.ts re-export 無撞名、無舊版 fallback 路徑。code-reviewer 判定 APPROVE（零發現）：版本挑選為數字比較非字典序（v10 > v2 驗證）、dist 建置後路徑實測正確、保底問句對照真實資產檔內容核實、暫存目錄清理即使測試失敗也可靠。

### T-13 Validate 重寫（ajv、六份 schema）

- **做什麼**：系統必須以 ajv（JSON Schema draft 2020-12）重寫 schema 驗證層 `packages/core/src/validate.ts`：啟動時編譯六份 schema，驗證通過回傳深拷貝，失敗丟 SchemaValidationError（訊息含違規路徑，但不含金鑰或整段使用者內容），一律 fail-closed。不做：不修補資料、不「修一修放行」。
- **輸入**：[03-interfaces §3.5](./03-interfaces.md)、[02-components §3.6](./02-components.md)、`src/jarvis/lib/schema.py` 的既有案例。
- **交付物**：`packages/core/src/validate.ts` 與 Vitest 測試。
- **驗收**：既有 schema 測試案例平移全綠，if/then 條件補測（value 卡必填 status 的正反例；FR-26）；六份 schema 名都可查驗。
- **依賴**：T-04。
- **執行者**：subagent（sonnet 級）。
- **驗收證據（2026-07-10 完成）**：`packages/core/src/validate.ts` 以 ajv（draft 2020-12）落地，35 條 Vitest 全綠（主 agent 親測 core 整包 204 條全綠）；既有 schema.py 案例平移、value 卡 if/then 正反例（FR-26）、scene-digest 與 skeleton-draft 新案例逐欄對照 schema、六份 schema 名可查驗、錯誤訊息只含路徑與欄位名不回顯資料值（含 sk-ant- 字樣輸入的實測）。ajv 設定與 tools/validate-schemas 先例一致（strictRequired 關閉、加 allErrors 且錯誤排序決定性）。router 銜接完成：SchemaValidationError 移居 validate.ts 轉手匯出、validateSignal 改共用 validate、補 T-09 審查的 when 缺失防禦（router 22 條全綠、測試斷言例外類別不比對訊息文字、不脆弱）。code-reviewer 判定 APPROVE（零發現）。備註兩則：schema 載入目前走 Node readFileSync，app 形態打包時需換（檔頭已註記，屬 T-14/T-21 之後的整合範圍）；package-lock.json 為三套件首次完整鎖定（近 4000 行），commit 拆分時應歸入 monorepo 初始化而非本卡。

- **做什麼**：系統必須新寫 `packages/app/src/api-client/`：包裝官方 SDK 提供 `streamMessage`（SSE 事件流，工具呼叫 input 拼完整才吐事件）與 `getSessionUsage`，模型三級對映（flagship、mid、light 對映 opus、sonnet、haiku 實際 id），支援 prompt caching 標記與每回合 maxTokens 上限，API 失敗吐 error 事件後結束、絕不自動重試。金鑰取用先以注入樁（stub）實作，正式 KeyVault 在 T-20 接上。不採用任何 agent framework（ADR-13 決定 5）。
- **輸入**：[03-interfaces §4.2](./03-interfaces.md)、[02-components §3.9](./02-components.md)、T-07 的煙霧測試結論。
- **交付物**：`packages/app/src/api-client/` 與單元測試（SDK 以假件 mock）。
- **驗收**：串流逐字、工具呼叫事件、usage 累計三者各有測試（FR-18、FR-19）；「失敗絕不自動重試」有測試斷言（01-goals 第 6 章費用護欄第一道）。
- **依賴**：T-03、T-07。
- **執行者**：主 agent（護欄要可稽核，屬整合面）。

### T-15 DialogueLoopEngine、DisciplineChecker 與提示配方

- **做什麼**：主 agent 必須新寫 `packages/core/src/engine/`：每回合五步狀態機（清洗、感知、判斷、產圖寫卷宗、存狀態），依 [03-interfaces §6](./03-interfaces.md) 配方組系統提示（人格鐵律、當前 StageGuide、狀態摘要、卷宗節錄、場景摘要，快取邊界在穩定前綴尾端），依 §5 掛載規則管兩個工具（report_signals 每輪必掛、emit_diagram 僅起草輪掛且只給選定那張圖的 diagram-guide），內建 DisciplineChecker（問號計數、模式宣告禁語 regex、單輪圖名計數，blocking 違規攔下要求重寫至多一次）。所有失敗走 [03-interfaces §7](./03-interfaces.md) 錯誤與保底總表，一種失敗只有一種保底。不做：不直接碰 Excalidraw、金鑰、檔案系統（全部經注入介面）。
- **輸入**：[03-interfaces §2、§3.6、§3.7、§5、§6、§7](./03-interfaces.md)、[02-components §3.1、§4](./02-components.md)、[05-flows §3.a、§3.b](./05-flows.md)、`src/jarvis/SKILL.md`（人格與八條靈魂鐵律的抽取來源）、`src/jarvis/mcp_server.py`（職責劃分藍本）、`src/jarvis/check_transcript.py`（紀律規則 R1 到 R4 的對照）。
- **交付物**：`packages/core/src/engine/`（含 `discipline.ts`）、單元測試（ApiClient 與 SceneBridge 以假件注入）。
- **驗收**：五步狀態機對照 [05-flows §3.a](./05-flows.md) 逐步有測試；DisciplineChecker 對 FR-1、FR-3、FR-4 各有正反例（FR-32）；保底總表逐列有對應測試（感知驗不過退 fallback 問句對應 FR-2，三軸未達標不產圖對應 FR-8，質詰節流對應 FR-5，直球攤選項對應 FR-6）；一次 runTurn 至多一張圖、至多一問收尾、至多一條質詰。
- **依賴**：T-09 到 T-14。
- **執行者**：主 agent（對談行為與口吻是產品靈魂）；測試撰寫可派 tdd-guide（sonnet 級）。

### T-16 感知品質驗收（expense-app golden set）

- **做什麼**：系統必須用 `examples/expense-app` 的逐字稿當標準答案集（golden set，拿已知正確結果對照新實作的比對集），驅動 T-15 的引擎逐輪重放，比對 app 形態與技能形態的三軸成熟度分數落點與階段判定，據此調校提示配方。不做：不為過測試而改標準答案。
- **輸入**：[02-components §3.1](./02-components.md) 感知品質驗收段、[設計文件 03 §3.1](../design-2026-07-10/03-architecture.md)、`examples/expense-app/` 逐字稿。
- **交付物**：golden set 重放腳本與比對報告、提示配方的調校紀錄。
- **驗收**：三軸分數與技能形態落點差距在容差內（暫定每軸 0.1，依 [設計文件 03 §11 開放問題 5](../design-2026-07-10/03-architecture.md)，實測後定案並記錄）；達標輪次判定一致（支撐 FR-8 的門檻行為與 [01-goals 第 8 章](./01-goals.md) 第 2 至 3 週閘門第 2 條）。
- **依賴**：T-15。
- **執行者**：主 agent。

### T-31 技能形態反寫引擎退役（2026-07-10 拍板新增）

- **做什麼**：系統必須落實 ADR-12「全形態一步到位」的拍板裁決（[拍板決策紀錄](../decisions/2026-07-10-adr-12-13-14-ratification.md)第 2 條）：自 `src/jarvis/scripts/mcp_server.py` 移除 format_diagram 工具；`rewrite.py`、`lib/mermaid_flow.py` 與其測試（test_rewrite 等反寫相關）退役移除；技能形態的說明文件（SKILL.md 等）同步刪去手勢反寫與整理功能的描述，明示新產 .mmd 為草稿與匯出物、圖正本為場景 JSON。不做：不動與反寫無關的技能形態功能（種子抽取、一致性檢查、其餘 mcp 工具照舊）。
- **輸入**：ADR-12「適用範圍」段、拍板決策紀錄第 2 條、`src/jarvis/scripts/mcp_server.py` 與 `src/jarvis/rewrite.py` 現況。
- **交付物**：退役後的 `src/jarvis/`、更新後的技能文件。
- **驗收**：repo 內不再有 format_diagram 工具與反寫引擎的可執行入口；其餘 pytest 全綠（退役不弄壞留下的功能）；SKILL.md 不再宣稱整理功能。
- **依賴**：T-01。
- **執行者**：subagent（sonnet 級），主 agent 驗收文件措辭。
- **驗收證據（2026-07-10 完成）**：rewrite.py、lib/mermaid_flow.py、anchored-gesture.schema.json、test_rewrite.py（97 條）刪除；mcp_server 移除 format_diagram（剩 propose_diagram 與 continue_dialogue，分派表與宣告一致）；解耦點（lib/schema.py 的 legacy 分支、seed_scan 註解）逐一處理；SKILL.md 的 P2.5 改寫為「改圖只剩口述」且不再宣稱整理功能；佈署副本已同步。主 agent 親測 pytest 576 過 1 跳過（自 708 減 134 條，對應刪除清單，另補 2 條新測試）。code-reviewer 判定 APPROVE（0 CRITICAL/HIGH、2 MEDIUM、1 LOW 均已補強）：協定層淺驗證補「漏填頂層必填」測試、viewer 前端提示文字改為誠實退役說明（app.js 按鈕未動——完整檢視器退役屬 ADR-14 範圍，等 app 側 SceneBridge 有替代品再做，過渡態為後端誠實回絕）、退役訊息加不 monkeypatch 的端對端測試（先紅後綠驗證）。殘留備忘：tests/dialogues/p3 逐字稿的歷史敘事提及 rewrite.py（純敘事零功能影響，保留不改寫歷史紀錄）。

這一波在講：把 AI 與人共用一塊畫布的協作層做出來、把卷宗寫入器移植完（提前到第 3 週，不留到第 4 週）、把四個 UI 元件與金鑰保管拼上，最後用 e2e 驗收收攏。UI 四卡互相獨立可平行派工。

### T-17 SceneBridge 場景協作層

- **做什麼**：系統必須新寫 `packages/app/src/scene-bridge/`——全 repo 唯一允許 import Excalidraw API 的模組——實作五個介面：importMermaid（五種原生圖型轉入，轉入當下補語意鍵與 frame 標記）、applySkeleton（套用機制分兩軌：同一輪內的串流中斷續畫與整張重畫走整批替換——先清同 frame 標記下的舊 AI 元素、再全數上新元素，絕不疊影；跨輪更新既有圖走語意鍵 upsert——同鍵元素就地改內容、不動位置與尺寸，更新草稿中不再出現的鍵其對應 AI 元素移除；兩軌都不碰人畫的元素）、readScene（去座標留結構與文字的 SceneDigest，每段元素文字先過 Sanitize，元素數超過門檻退化為層級摘要並標 truncated）、diffScene（純函式差集）、exportScene（SVG 與 PNG）。另對 updateScene、getSceneElements、convertToExcalidrawElements、匯出四個上游 API 寫合約測試防 0.x 破壞性升版。不做：不決定畫什麼、不解讀人改圖的意圖、不落盤。
- **輸入**：[03-interfaces §2、§4.1](./03-interfaces.md)、[02-components §3.8](./02-components.md)、[04-data §3.4、§3.5](./04-data.md)、[05-flows §3.c、§3.e](./05-flows.md)、[spec/09 的 ADR-12 條目](../../spec/09-architecture-decisions.md)「場景套用機制分兩軌」段（兩軌機制的權威定義；歷史草稿：[adr-drafts](../design-2026-07-10/adr-drafts/adr-scene-json-truth.md)）。
- **交付物**：`packages/app/src/scene-bridge/`、單元測試、四條合約測試。
- **驗收**：五介面各有測試（FR-9、FR-12、FR-14）；整批替換有「重畫不疊影、人畫元素不動」的測試（e2e 翻譯表第 18 條）；跨輪 upsert 有「同鍵元素就地改內容、位置尺寸不變」的測試（FR-10）；跨輪 upsert 有「人畫元素及其綁定在更新後存活」的測試（FR-10）；readScene 對同一場景輸出決定性相同的 digest；injection_suspect 旗標會被打上且觸發本輪禁用截圖的判定（不變式 9）；合約測試全綠。
- **依賴**：T-06、T-11、T-13。
- **執行者**：主 agent（新寫且是換牌收口點）。

### T-18 DossierWriter 移植（38 條測資）與落盤轉接層

- **做什麼**：系統必須把 `src/jarvis/dossier.py` 的驗證與渲染純函式直譯進 `packages/core/src/dossier/`（validatePlan、renderIntentMd、renderArchitectureMd、renderReadme），落盤層重寫為 `packages/app` 的 Capacitor Filesystem 轉接層（commitPlan，只寫文件沙盒，兩階段 fail-closed 不落半套）。渲染須落實 04 補遺的三項：決策照輕量 ADR 三段結構（FR-36）、README 帶導讀段與最後更新日（FR-39）、限制條件與 glossary.md 選填小節（FR-42）；落盤前做場景檔規範化序列化（鍵排序、固定縮排、剝離 updated、固定 versionNonce、濾 isDeleted）。不做：不產生內容、不碰畫布（匯出物向 SceneBridge 要）。
- **輸入**：[03-interfaces §3.8](./03-interfaces.md)、[02-components §3.7](./02-components.md)、[04-data §2、§3.1、§5](./04-data.md)、`src/jarvis/dossier.py` 與其 pytest。
- **交付物**：`packages/core/src/dossier/`、app 側轉接層、Vitest 測試，落盤層以 Playwright 補測。
- **驗收**：一致性 38 條測資平移全綠（FR-23、FR-25、FR-26）；validatePlan 對路徑逃逸、catalogId 不存在、近似圖缺 approxNote、缺標題（FR-40）、敘事段清空各有紅例（FR-11 的 approxNote 出生紀錄規則）；FR-36、FR-39、FR-42 的渲染輸出各有 golden 比對；規範化序列化有「同景重存 diff 為零」的測試（FR-24）。
- **依賴**：T-13、T-17。
- **執行者**：subagent（sonnet 級，量大但機械），主 agent 驗收轉接層。

### T-19 04 補遺資料層落地（assets 側七項與 Python 同步）

- **做什麼**：系統必須改版 `assets/` 的資料資產七項：card schema 加 howToVerify 與 doneLooksLike 兩個選填欄位（FR-34、FR-35，能力塊落盤用流程卡的正典在 [04-data §3.3](./04-data.md)）；stage-guides 通用引導加 FR-38 回改提議句、ops 階段引導加 FR-37 收場段（收場不是第七個階段，Phase 枚舉維持六值）；diagram-guides 全體加 FR-40 標題與圖例規則、時序圖那份加 FR-41 失敗分支指示；router-rules.json 加 FR-43 一條（進入架構半且無脈絡圖時路由到 c4-context）。另依 2026-07-10 拍板加第八項：catalog.json 與 catalog.schema.json 的 fidelity／approxNote 判準改以「mermaid-to-excalidraw 可轉五種」為準，使用旅程圖（journey）重標為近似。同步讓 Python 技能形態的寫入器認得新選填欄位。其餘三項渲染段（FR-36、FR-39、FR-42）落在 T-18，本卡不重複。不做：不動必填欄位、不新增第七個階段、不為失敗流增設 catalog 第 24 張圖（留待 spec 回寫定案）。
- **輸入**：[04-data §3.3、§4](./04-data.md)、[設計補遺 04 第一、二節](../design-2026-07-10/04-gap-rulings-addendum.md)、[01-goals 第 5 章](./01-goals.md) FR-34 到 FR-43。
- **交付物**：assets/ 七項改版、Python 寫入器同步修改、stage-guides 新版本檔（改版是新增 v(N+1).json 不改舊檔）。
- **驗收**：舊卷宗不改動即通過新 card schema（向後相容，FR-34、FR-35）；router 測試加 FR-43 規則的命中案例；兩形態 pytest 與 Vitest 都綠（[04-data §4](./04-data.md) 同步規則 4）。
- **依賴**：T-04（router 案例補測另需 T-09 完成後合入）。
- **執行者**：subagent（sonnet 級）。

### T-20 KeyVault 與四道費用護欄

- **做什麼**：系統必須新寫 `packages/app/src/key-vault/`：金鑰明文唯一持有者（只活在模組閉包，iPad 走 Keychain 外掛且 accessibility 設 WhenUnlockedThisDeviceOnly，桌機提供 session-only 與 WebCrypto 包裝 localStorage 兩檔），validateKey 以最低成本呼叫（haiku 一個 token）驗證、通過才准 setKey（唯一例外：離線暫存不標已驗證），錯誤與 log 全域套 sk-ant- 遮罩。同時把四道費用護欄在 ApiClient 補完整：每回合 max_tokens 上限且失敗不自動重試、常駐累計 token 與估價、單場軟上限先問再續、固定前綴 prompt caching。不做：金鑰不進 window、React state、持久化狀態或 log。
- **輸入**：[03-interfaces §4.2、§4.3](./03-interfaces.md)、[02-components §3.10](./02-components.md)、[01-goals 第 6 章費用節、第 7 章護欄表](./01-goals.md)、[05-flows §3.d](./05-flows.md)。
- **交付物**：`packages/app/src/key-vault/`、ApiClient 護欄補完、單元測試、getKey 呼叫範圍的 lint 圈禁。
- **驗收**：FR-16、FR-17 各有測試（含 401、離線、429 三分支）；四道護欄各有可執行的測試或可檢查的 UI 斷言（01-goals 第 6 章「皆屬必、驗收比照功能需求」）；故意在錯誤訊息塞金鑰的測試被遮罩擋下。
- **依賴**：T-14。
- **執行者**：主 agent 實作，security-reviewer（sonnet 級）複審。

### T-21 ChatPanel 對話面板

- **做什麼**：系統必須實作對話面板：串流逐字顯示、承接打字與語音交付、AI 回合中鎖送出鍵並顯示狀態藥丸、中文組字中 Enter 不送出（isComposing）、以消毒渲染方式呈現訊息（不直接 innerHTML）。不做：不含方法論邏輯、不直接呼叫模型。
- **輸入**：[02-components §3.12、§4 第 1、2 列](./02-components.md)、[設計文件 02 §3.1、§4.2](../design-2026-07-10/02-experience.md)、[05-flows §3.a](./05-flows.md)。
- **交付物**：`packages/app/src/ui/` 的 ChatPanel 與元件測試。
- **驗收**：e2e 翻譯表第 15 條（IME）與第 17 條（防重送與狀態顯示）可通過；串流顯示接 T-15 引擎跑通一輪（FR-1、FR-18）。
- **依賴**：T-15。
- **執行者**：subagent（sonnet 級），話術與狀態文案由主 agent 定稿。

### T-22 CanvasHost 畫布宿主

- **做什麼**：系統必須實作畫布宿主：掛載 Excalidraw 元件並把 excalidrawAPI 控制柄交給 SceneBridge、依 T-06 結論管 pen-only 模式、實作「人動筆 AI 停筆」中斷訊號與「jarvis 畫圖中」藥丸、分批上畫節奏（一批一個語意單位，間隔約 150 到 250 毫秒）、「？」小抄（pen-only 分工與基本操作，Esc 或點外收起）。不做：不直接呼叫 Excalidraw API 做業務（只掛載與轉交控制柄）。
- **輸入**：[02-components §3.12、§4 第 13、20 列](./02-components.md)、[設計文件 02 §4.3、§4.4](../design-2026-07-10/02-experience.md)、[05-flows §3.b](./05-flows.md)。
- **交付物**：`packages/app/src/ui/` 的 CanvasHost 與元件測試。
- **驗收**：e2e 翻譯表第 28 條（小抄）通過；中斷訊號讓引擎停止剩餘批次且對話補一句畫到哪停了（FR-9 的可視進度、FR-13 的 pen-only 接線）。
- **依賴**：T-05、T-17。
- **執行者**：subagent（sonnet 級）。

### T-23 FileCabinet 檔案櫃

- **做什麼**：系統必須實作檔案櫃：列出卷宗與檔案（監看文件目錄自動更新）、以消毒過的 markdown 渲染器呈現內容、圖用匯出圖呈現且點圖請 SceneBridge 載回畫布、被刪檔明確佔位、切換競態防護（最後選擇者贏）、孤兒圖標示、頂欄圖名顯示、分享匯出整包或單檔。不做：不寫入卷宗（只讀與轉呼叫）。
- **輸入**：[02-components §3.12、§4 第 19 列](./02-components.md)、[設計文件 02 §3.2、§4.7](../design-2026-07-10/02-experience.md)、[05-flows §4 邊界表](./05-flows.md)。
- **交付物**：`packages/app/src/ui/` 的 FileCabinet 與元件測試。
- **驗收**：e2e 翻譯表第 12、13、14、23、27 條通過；FR-23（檔案 App 可見可匯出）與 FR-27（整包匯出）在真機抽驗；壞場景檔被 Validate 擋下留舊景（e2e 第 25 條、FR-26）。
- **依賴**：T-17、T-18。
- **執行者**：subagent（sonnet 級）。

### T-24 Settings 設定頁

- **做什麼**：系統必須實作設定頁：金鑰輸入與測試連線（四種白話結果話術：成功、金鑰不對、沒網路、額度不足）、一鍵清除、語音與 pen-only 開關、慣用手與外觀。另補全域的斷線橫幅與空狀態引導（沒有卷宗或場景時白話提示、不發請求）。不做：不碰金鑰明文（只轉呼叫 KeyVault）。
- **輸入**：[02-components §3.12、§4 第 18 列](./02-components.md)、[設計文件 02 §3.3、§4.1](../design-2026-07-10/02-experience.md)、[05-flows §3.d、§4](./05-flows.md)。
- **交付物**：`packages/app/src/ui/` 的 Settings、橫幅與空狀態元件、元件測試。
- **驗收**：FR-16、FR-17 的設定流程含三種失敗話術逐字對照 [05-flows §3.d](./05-flows.md)；e2e 翻譯表第 8 條（斷線橫幅兩級）與第 9 條（空狀態不打 API）通過。
- **依賴**：T-20。
- **執行者**：subagent（sonnet 級）。

### T-25 e2e 宿主要補 14 條

- **做什麼**：系統必須把 e2e 翻譯表判定「宿主要補」的 14 條（第 5、8、9、12、13、14、15、17、18、22、23、25、27、28 條）全部寫成 Playwright 案例並跑綠，是 FR-15 的收尾工作。其中第 5 與第 22 條依附佈景主題功能——去留已於 2026-07-10 拍板：v1 不做佈景主題，該兩條記豁免（豁免理由與紀錄見[拍板決策紀錄](../decisions/2026-07-10-adr-12-13-14-ratification.md)），本卡實補 12 條。不做：不重測 8 條「內建即滿足」（那在 T-06 真機回歸）。
- **輸入**：[設計文件 02 §7 全表](../design-2026-07-10/02-experience.md)、[01-goals 第 5 章 FR-15](./01-goals.md)、各 UI 卡的既有元件測試。
- **交付物**：`packages/app` 的 Playwright e2e 套件。
- **驗收**：14 條各有對應案例且通過（或有拍板豁免紀錄），逐條標注翻譯表編號（FR-15）。
- **依賴**：T-20 到 T-24。
- **執行者**：subagent（sonnet 級）。

### T-26 .mmd 舊卷宗單向遷移

- **做什麼**：系統必須實作決定性遷移腳本（不呼叫 AI、零花費、可離線）：卷宗首開偵測 v1 條目即徵求同意，五種原生圖型經 importMermaid 轉入場景檔並重出 SVG，非原生者原地不動列為「待對談中重畫」；可重入（已有 sceneFile 且檔案存在即跳過，兩階段寫入暫存檔再改名）；.mmd 與既有 .png 原樣保留。不做：不回寫 .mmd、不做雙向互通（FR-33 明列 v2）。
- **輸入**：[04-data §6 全節](./04-data.md)、[02-components §5 規則 6](./02-components.md)、`examples/expense-app/` 當測試樣本。
- **交付物**：遷移模組與測試（以 expense-app 三張 .mmd 為案例）。
- **驗收**：expense-app 的 00-bridge、high-level-arch、er 三條轉入成功且 approxNote 出生紀錄保留（FR-11 的追溯規則、FR-24）；中途中斷後重跑從斷點接續、原檔位元組不變（FR-23 的 O-1 精神，發版清單的可重入規定）。
- **依賴**：T-17、T-23。
- **執行者**：subagent（sonnet 級）。

## 7. Wave 4：第 4 週，語音、發版與最終驗收

這一波在講：補上按住說話，照發版檢查清單逐項打勾發出 TestFlight，最後用一個真專案做自我狗糧驗收——產品能不能把「替誰解決什麼痛」講到讓沒參與的人聽懂。

### T-27 VoiceInput 按住說話

- **做什麼**：系統必須實作語音輸入：按住期間經 `@capacitor-community/speech-recognition`（底層 SFSpeechRecognizer，zh-TW）即時逐字滾出辨識稿，放開後落入輸入框預設手動確認送出；上滑取消；「放開自動送出」開關含緩衝取消；「修正後重送」；權限被拒或辨識失敗 fail-closed 退打字；桌機退化 Web Speech 或純打字。不做：不直接觸發 AI 呼叫、不做即時語音對話（FR-31 明列 v2）。
- **輸入**：[03-interfaces §4.4](./03-interfaces.md)、[02-components §3.11](./02-components.md)、[05-flows §3.f](./05-flows.md)、[設計文件 02 §4.6](../design-2026-07-10/02-experience.md)。
- **交付物**：`packages/app/src/voice/`、shell 外掛設定、元件測試。
- **驗收**：真機口述十句記帳 App 相關語句，經確認框送出後正確進入對話且先過 Sanitize（FR-20、FR-21，即 [01-goals 第 8 章](./01-goals.md) 第 4 週閘門第 1 條）；四條失敗分支各真機抽驗一次；桌機退化路徑可用（FR-22）。
- **依賴**：T-21。
- **執行者**：主 agent（原生外掛整合），真機驗證由產品擁有者。

### T-28 release checklist 執行

- **做什麼**：產品擁有者與主 agent 必須照 [01-goals 第 8 章](./01-goals.md) 發版檢查清單逐項打勾：全部測試綠、六條 Pencil 判準真機抽驗、BYOK 錯誤路徑抽驗、離線開檔抽驗、隱私政策頁連結有效、版本號與 tag 一致（semver，TestFlight 期間主版鎖 0、build number 遞增）、release note 寫完。同時執行 [01-goals 第 8 章](./01-goals.md) 第 2 至 3 週閘門的完整記帳 App 劇本演練（若尚未在 Wave 3 收尾時做過）。不做：任一項不過不發版。
- **輸入**：[01-goals 第 8 章](./01-goals.md)、[設計補遺 04 第三節](../design-2026-07-10/04-gap-rulings-addendum.md)。
- **驗收**：清單逐項有打勾證據；記帳劇本一鏡到底不靠人工救場，六步逐項過（對應 FR-1 到 FR-12 的閘門級驗證，含模擬 API 失敗一次確認 FR-11 保底鏈）。
- **依賴**：Wave 3 全部。
- **執行者**：主 agent 彙整，產品擁有者簽核。

### T-29 TestFlight 發版

- **做什麼**：系統必須發出 TestFlight 內測版：build 在 git 打 tag，至少一位非開發成員裝機成功；壞版時停用該 build 回推上一個 tag 重發。不做：不上正式 App Store（v1 範圍外）。
- **輸入**：[01-goals 第 8 章](./01-goals.md) 第 4 週閘門與發版清單骨架、T-08 前置物。
- **驗收**：非開發成員裝機成功的證據（[01-goals 第 8 章](./01-goals.md) 第 4 週閘門第 2 條，支撐第 3 章宣告 10）；tag 與版本號一致。
- **依賴**：T-08、T-28。
- **執行者**：產品擁有者，主 agent 協助。

### T-30 自我狗糧最終驗收

- **做什麼**：產品擁有者必須用 jarvis 規劃一個真專案（不是記帳 App 範例），走完聊、畫、改、讀回、落盤全程；把產出卷宗拿給沒參與對話的人讀。順帶完成兩件量測收尾：場景摘要元素數門檻（暫定 300）與感知容差（暫定 0.1）依實測定案並回寫 [04-data §7](./04-data.md) 待拍板清單。不做：不代替讀者回答。
- **輸入**：[01-goals 第 8 章](./01-goals.md) 第 4 週閘門最終驗收段、[04-data §7](./04-data.md)。
- **驗收**：讀者能複述「這產品替誰解決什麼痛」；檔案 App 看得到 intent.md、場景檔、匯出圖、README、session.json；intent.md 以使用者原話寫成、價值假設有標註（FR-23、FR-25、FR-34；[01-goals 第 3 章](./01-goals.md) 宣告 10 全數兌現）。
- **依賴**：T-27、T-29。
- **執行者**：產品擁有者。

## 8. 收尾提醒

任務全數完成後，回頭處理三件事：把本清單各卡累積的實測定數（元素門檻、感知容差、串流首字目標）回寫 [04-data §7](./04-data.md) 與 spec；把 [設計文件 02 §9](../design-2026-07-10/02-experience.md) 與 [設計文件 03 §11](../design-2026-07-10/03-architecture.md) 的開放問題逐條銷帳或立新決策紀錄；清掉 spike 與 golden set 重放產生的暫存物（放 scratchpad 者隨手刪，repo 內者移入 docs 歸檔或刪除）。
