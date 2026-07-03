# 市場競品調查：視覺化／低程式碼／節點式／IDE 增強的開發者介面

> 本檔為第二輪盡職調查（due diligence，指投資或立案前做的徹底查證）中，由「市場競品調查員」獨立完成的乾淨盤點。所有事實都附了可查證的網址；查不到的地方會明確標「推測待查」。

---

## 白話導讀（先看這段就懂全貌）

想像我們要做一個「給工程師用的全新介面」，它的核心理想是四件事：

1. **隨時召喚模組**：工程師腦中想到一個功能（例如「使用者登入」），就能立刻把對應的程式積木叫到面前，不必在資料夾裡翻找。比喻：像在桌上喊一聲「把登入這塊拿過來」，它就自己飛過來。
2. **關係視覺化**：把程式裡「誰呼叫誰、誰依賴誰」用圖畫出來，而不是埋在一堆文字裡。比喻：把城市的地下管線全部攤在地圖上看。
3. **多粒度檢視**：同一個系統，能像 Google 地圖一樣，從「整個國家」一路平滑放大到「某條巷子的門牌」，中間不會斷掉。比喻：拉近拉遠都看得到對的細節。
4. **漸進式增強容錯監控**：系統一邊跑、一邊長大，遇到壞掉的零件不會整個垮，還能即時看到哪裡出問題。比喻：飛機某顆引擎熄火還能繼續飛，而且儀表板馬上亮紅燈告訴你。

市面上沒有任何一家把這四件事「合在一起」做完整。大家各自只做到其中一兩塊：畫架構圖的很會畫圖（第 2 項）但不會「召喚」也不會「監控」；節點式工具很會「拖拉組裝」（接近第 1 項）但畫不了真實大型程式的關係；AI 編碼助手很會「生成程式」但給你的是平面文字、沒有地圖感（缺第 2、3 項）；監控平台很會「看系統健康」（第 4 項）但跟你寫程式的當下完全脫節。

下面逐家拆解，最後用一張總表標出「最大空白」在哪裡。

```mermaid
mindmap
  root((開發者介面<br/>競品全景))
    架構視覺化與文件化
      Structurizr
      IcePanel
      CodeSee
      Sourcegraph
      CodeScene／CodeCharta
    節點式與視覺化程式
      n8n
      Node-RED
      Unreal Blueprints
      Figma
    低程式碼平台
      OutSystems
      Mendix
      Retool
      Bubble
    AI編碼與生成式介面
      Cursor
      v0
      Replit
      Copilot生態
    語意縮放與大畫布
      Eagle Mode
      tldraw
      Miro
    可觀測性與監控
      Datadog
      Grafana
```

---

## 名詞速查（縮寫與術語第一次出現的全名與白話）

- **低程式碼（Low-Code）**：少寫程式碼、多用「拖拉設定」就能做出軟體的平台。比喻：用樂高積木蓋房子，而不是一磚一瓦自己砌。
- **節點式（Node-Based）／視覺化程式（Visual Programming）**：用一個個「節點」（方塊）加上「連線」來組裝邏輯，連線代表資料或執行的流向。比喻：用一張流程圖直接當作會跑的程式。
- **整合開發環境（Integrated Development Environment，簡稱 IDE）**：把寫程式、找錯、執行、除錯都包在一起的軟體，例如 VS Code。
- **語意縮放（Semantic Zoom）**：放大縮小時，畫面不是單純把東西變大變小，而是「依照縮放程度顯示不同層次的內容」。比喻：地圖縮小時只看到城市名，放大後才浮出街道與店家。
- **可縮放使用者介面（Zoomable User Interface，簡稱 ZUI）**：整個介面就是一張無限大的畫布，所有東西都靠「縮放」進出。
- **無限畫布（Infinite Canvas）**：沒有邊界、可以一直往外拉的工作平面，像永遠畫不滿的白板。
- **可觀測性（Observability）**：從系統對外吐出的訊號（指標、日誌、追蹤）反推系統內部到底發生什麼事的能力。比喻：不打開引擎蓋，只看儀表板就知道車子哪裡怪。
- **分散式追蹤（Distributed Tracing）**：一個請求穿過很多個服務時，把它一路經過的足跡串起來看。
- **服務地圖（Service Map）**：把系統裡各個服務「誰呼叫誰」自動畫成一張連線圖。
- **C4 模型（C4 Model）**：一種把軟體架構分成四層（情境 Context、容器 Container、元件 Component、程式碼 Code）由粗到細描述的方法，本身就是一種「多粒度」的表達法。
- **圖即程式碼／文件即程式碼（Diagrams-as-Code / Docs-as-Code）**：用寫文字檔的方式（而不是手動拖拉）來定義圖與文件，好處是能版本控管、能自動產生。
- **大型語言模型（Large Language Model，簡稱 LLM）**：能讀寫自然語言與程式碼的 AI 模型，例如 GPT、Claude。
- **程式碼圖譜（Code Graph）**：把程式裡的「定義、引用、符號、彼此關係」結構化成一張可查詢的圖。
- **抽象語法樹（Abstract Syntax Tree，簡稱 AST）**：把程式碼解析成樹狀結構，讓機器能精確理解語法。
- **拉取請求（Pull Request，簡稱 PR）**：把改好的程式提交、請人審查與合併的標準流程。

---

## 一、架構視覺化與文件化工具

> 白話：這一類工具專門做「第 2 項：關係視覺化」與「畫架構圖、寫架構文件」。它們是目前最接近「把系統關係畫出來」的一群，但幾乎都不負責「召喚模組」「跑系統」「監控」。

### 1. Structurizr

- **它做到哪裡**：以「圖即程式碼」方式實作 C4 模型。架構師用 Structurizr 專屬描述語言（DSL）寫出模型，工具再依同一份模型自動產生多張不同層級的圖（情境、容器、元件）。
- **強在哪**：一份模型、多張視角圖，天生支援「由粗到細的多粒度」表達；能版本控管、能進 CI（持續整合）流程。是 C4 模型作者 Simon Brown 的官方參考實作，權威性高。
- **缺什麼**：學習曲線陡、需要手動建模，圖跟「真實程式碼」之間沒有自動連動（你改了程式，圖不會自己更新）。它是「畫給人看的文件」，不是「從程式自動長出來的地圖」，更不能召喚或執行模組。
- 來源：[Structurizr 官網](https://structurizr.com/)、[Structurizr 文件](https://docs.structurizr.com/)、[IcePanel vs Structurizr 比較](https://icepanel.io/blog/2025-11-14-icepanel-vs-structurizr)

### 2. IcePanel

- **它做到哪裡**：雲端、協作式的 C4 架構圖工具。核心是「所有圖共用同一個物件圖譜（單一資料來源）」，因此改一處、各圖同步；產出的是可互動、可逐層鑽入的圖，而非死掉的靜態畫布。
- **強在哪**：拖拉操作、上手快、適合團隊一起編輯；逐層鑽入（drill-down）天然支援多粒度瀏覽。比 Structurizr 更平易近人。
- **缺什麼**：仍是「人手建模」，不會自動掃描真實程式碼產生關係；偏設計與溝通文件，不碰執行、不碰即時監控、不能召喚模組。
- 來源：[IcePanel 官網](https://icepanel.io/)、[IcePanel vs Structurizr](https://icepanel.io/blog/2025-11-14-icepanel-vs-structurizr)、[C4 圖工具 Top 9](https://icepanel.io/blog/2025-08-28-top-9-tools-for-c4-model-diagrams)

### 3. CodeSee

- **它做到哪裡**：主打「持續理解程式碼（Continuous Code Understanding）」。會自動掃描儲存庫，產出可編輯的「程式碼地圖（Codebase Maps）」，用箭頭畫出檔案對檔案的依賴；還能在 PR 上產生「審查地圖」，凸顯這次改動牽動了哪些檔案。
- **強在哪**：圖是「從真實程式碼自動生成」的，這點勝過純手繪工具，最接近「第 2 項：關係視覺化」的自動化版本；對新人上手與 PR 審查的清晰度幫助大。
- **缺什麼**：顆粒度大致停在「檔案／資料夾／依賴」層級，往下到函式級互動、往上到業務語意都較弱；不召喚、不執行、不監控。（註：CodeSee 近年產品活躍度與營運狀態值得再查，此處標「推測待查」。）
- 來源：[CodeSee 官網](https://www.codesee.io/)、[Code Visualization 學習中心](https://www.codesee.io/learning-center/code-visualization)

### 4. Sourcegraph（含 Cody 與程式碼圖譜）

- **它做到哪裡**：全公司等級的「程式碼搜尋（Code Search）」與「程式碼智能（Code Intelligence）」。底層是「程式碼圖譜（Code Graph）」，用自家開源協定 SCIP（SCIP Code Intelligence Protocol，繼承自舊的 LSIF）對程式碼建索引，理解定義、引用、符號與彼此關係，能跨整個程式庫精準、可窮舉地搜尋與跳轉。AI 助手 Cody 再把這套圖譜當作上下文餵給 LLM。
- **強在哪**：是少數真正建立「語意級程式碼關係」的工具——「誰定義、誰引用、誰呼叫」是可查詢的圖，而非畫出來的圖。最接近「召喚＋關係」的技術底座。
- **缺什麼**：呈現方式以「搜尋結果與跳轉」為主，不是一張可平滑縮放的大地圖（缺第 3 項的空間感）；不碰執行期監控。商業面變動需留意：2025 年 6 月 Sourcegraph 宣布停掉 Cody 的免費與 Pro 方案，個人用戶改導向新產品 Amp，企業版 Cody 仍維持。
- 來源：[Sourcegraph 官網](https://sourcegraph.com/)、[Cody 文件](https://sourcegraph.com/docs/cody)、[Cody 如何理解你的程式庫](https://sourcegraph.com/blog/how-cody-understands-your-codebase)、[Cody 免費／Pro 退場與 Amp（augmentcode 整理）](https://www.augmentcode.com/tools/sourcegraph-cody-vs-qodo)

### 5. 補充：CodeScene 與 CodeCharta（行為與隱喻式視覺化）

- **CodeScene**：在程式碼品質之上「疊行為資料」。用 Git（版本控制）的修改歷史找出「熱點（hotspot，最常被改且品質又差的檔案）」，並用「知識分布儀表板」標出哪段程式只有某個人懂（公車因子風險，bus factor，指關鍵人一旦離開團隊就停擺的風險）。對新人上手與風險定位很有用。
- **CodeCharta**：用「程式碼城市（Code City）」隱喻——每個檔案是一棟「建築」、每個資料夾是一個「街區」，建築的高矮寬窄代表行數、複雜度等指標，做出可互動的 3D 程式地圖，幫你決定先處理哪塊技術債。
- **白話定位**：這兩者把「關係視覺化」往「健康度與優先順序」延伸，但同樣不召喚、不執行、不即時監控。
- 來源：[CodeScene 開發者上手](https://codescene.com/resources/use-cases/developer-onboarding)、[CodeCharta 官網](https://codecharta.com/)、[CodeCharta GitHub](https://github.com/MaibornWolff/codecharta)

```mermaid
graph LR
  subgraph 手繪建模["人手建模（畫給人看）"]
    S[Structurizr]
    I[IcePanel]
  end
  subgraph 自動生成["自動掃程式碼（從程式長出來）"]
    C[CodeSee 檔案依賴]
    SG[Sourcegraph 語意圖譜]
    CS[CodeScene 行為熱點]
    CC[CodeCharta 3D城市]
  end
  手繪建模 -. 強：多視角文件<br/>弱：不連動程式 .-> 結論
  自動生成 -. 強：貼近真實程式<br/>弱：不執行不監控 .-> 結論((共同空白：<br/>不能召喚<br/>不能跑<br/>不即時監控))
```

---

## 二、節點式／視覺化程式

> 白話：這一類最接近「第 1 項：召喚與組裝模組」——你把一個個功能方塊拖到畫布上、用線連起來就能跑。但它們處理的是「自己畫的小流程」，而不是「既有大型程式庫的真實關係」。

### 6. n8n

- **它做到哪裡**：給技術團隊用的工作流自動化平台，畫布上拖拉節點、連線即成流程，內建 400 多個整合與原生 AI 節點，可自架（self-host）或雲端，授權採「公平碼（fair-code）」。節點裡可寫 JavaScript 與 Python。
- **強在哪**：把「外部服務串接」變成可視、可組裝的積木，這正是「召喚模組＋連線」的成熟範例；對 API（應用程式介面）與雲端應用整合特別強。
- **缺什麼**：它組裝的是「自動化流程」，不是真實軟體的內部架構；節點之間只表達「執行順序」，畫不出大型程式碼的依賴與多粒度結構；本身不是給你開發整個應用的 IDE。
- 來源：[n8n vs Node-RED 官方比較](https://n8n.io/vs/node-red/)、[n8n GitHub](https://github.com/n8n-io/n8n)

### 7. Node-RED

- **它做到哪裡**：源自 IBM 的「流程式（flow-based）」視覺工具，最早用來把硬體裝置、API、線上服務「接線」起來，物聯網（IoT，Internet of Things，指連網的實體裝置）與事件驅動場景特別常見。節點用「線」連接，線上會即時顯示訊息流與節點狀態，方便視覺除錯。
- **強在哪**：成熟、開源、即時狀態指示，把「資料在節點間流動」視覺化做得很直觀——很接近「邊跑邊看」的雛形。
- **缺什麼**：Function 節點僅限 JavaScript；同樣只表達自畫流程，不映射真實程式庫；不做語意縮放，畫布一大就難以綜觀。
- 來源：[視覺化程式：從 Unreal Blueprints 到 Node-RED](https://domaindrivendesign.org/visual-programming-from-unreal-engine-blueprints-to-node-red/)、[n8n vs Node-RED](https://n8n.io/vs/node-red/)

### 8. Unreal Engine Blueprints（虛幻引擎藍圖）

- **它做到哪裡**：遊戲引擎內建的節點式視覺腳本系統，連節點、拉線就能定義遊戲玩法、AI、介面與整套系統邏輯，不必寫 C++。
- **強在哪**：證明了「節點式視覺程式」能撐起極複雜的真實產品（整款 3A 遊戲），不是玩具；節點即可執行邏輯，是「視覺＝可跑程式」的最佳案例之一。
- **缺什麼**：綁死在遊戲引擎情境，無法套用到一般軟體開發；藍圖一大就出名地難讀（業界戲稱「義大利麵藍圖」，指線多到像一團麵條），凸顯「節點式缺乏多粒度與語意縮放」這個普遍痛點。
- 來源：[Unreal Blueprints 完整視覺腳本指南](https://generalistprogrammer.com/tutorials/unreal-engine-blueprints-complete-visual-scripting-guide-2025)、[UE5 節點理解](https://www.linkedin.com/pulse/understanding-nodes-unreal-engine-5-core-blueprints-harivishal-s-mfb7c)

### 9. Figma（含 Dev Mode）

- **它做到哪裡**：協作式介面設計工具。Dev Mode（開發者模式）讓開發者直接從設計檔導航、取出元件規格、變數（design tokens，設計權杖，指顏色／間距等可重複使用的設計值）與對應程式碼，並能自動產生 CSS、SwiftUI、Jetpack Compose、Android XML。2025 年透過模型上下文協定（Model Context Protocol，簡稱 MCP，指讓 AI 助手安全取用外部資料／工具的標準介面）把設計檔的結構化資訊直接餵給 Cursor、Copilot 等 AI。
- **強在哪**：無限畫布＋元件變體（variants）＋變數模式（如亮／暗、桌機／手機一鍵切換），是「視覺優先＋多狀態檢視」的標竿；MCP 讓「設計→程式」的橋接領先業界。
- **缺什麼**：它的對象是「使用者介面外觀」，不是「程式邏輯與系統架構」；不召喚程式模組、不畫程式依賴、不監控執行期。
- 來源：[Figma Dev Mode 官網](https://www.figma.com/dev-mode/)、[Dev Mode 指南（Figma 說明）](https://help.figma.com/hc/en-us/articles/15023124644247-Guide-to-Dev-Mode)、[Dev Mode 中的變數](https://help.figma.com/hc/en-us/articles/27882809912471-Variables-in-Dev-Mode)

---

## 三、低程式碼平台

> 白話：這一類把「做出整個應用」變成拖拉設定。它們最像「召喚並組裝模組來蓋軟體」，但組裝的是「平台自家的積木」，而且通常把使用者鎖在自己的生態裡。

### 10. OutSystems

- **它做到哪裡**：全端（full-stack）企業級低程式碼平台，視覺開發為主，但會產出「真實程式碼」（100% C#、JavaScript、SQL），跑在 Kubernetes（容器編排系統，指自動管理大量應用容器的調度平台）上，主打高可用性（High Availability，簡稱 HA，指部分元件故障時系統仍能持續運作）與自動擴展。連續九年獲 Gartner 企業低程式碼魔力象限「領導者」。
- **強在哪**：視覺組裝＋產出真碼＋企業級效能與韌性，是「拖拉做出能上線大應用」的代表；某種程度也內建監控與營運能力。
- **缺什麼**：本質是封閉平台的積木，難以套到「任意既有程式庫」；視覺層偏「表單／流程」，不是「程式碼關係的空間地圖」；學習曲線與授權成本高、有廠商鎖定（vendor lock-in，指換平台代價極高）疑慮。
- 來源：[OutSystems vs Mendix（官方）](https://www.outsystems.com/mendix-vs-outsystems/)、[Mendix vs OutSystems 2025（CLEVR）](https://www.clevr.com/blog/mendix-vs-outsystems-which-low-code-platform-wins)、[Gartner 企業低程式碼評論](https://www.gartner.com/reviews/market/enterprise-low-code-application-platform)

### 11. Mendix（西門子旗下）

- **它做到哪裡**：雲端原生、視覺優先的低程式碼平台，標榜各種技能程度的人都能協作開發。
- **強在哪**：比 OutSystems 更直覺、更適合非工程師，協作體驗好。
- **缺什麼**：同屬封閉積木生態；深度與對既有程式碼的對映能力不及純開發工具；同樣不提供「程式碼級關係地圖」與語意縮放。
- 來源：[Mendix vs OutSystems（Mendix 官方）](https://www.mendix.com/mendix-vs-outsystems/)、[Mendix vs OutSystems 2025](https://www.clevr.com/blog/mendix-vs-outsystems-which-low-code-platform-wins)

### 12. Retool

- **它做到哪裡**：用拖拉預製元件、快速做出公司內部工具（internal tools，指給員工自己用的後台管理介面）的平台。
- **強在哪**：開發者導向、做內部後台極快，把「資料表＋按鈕＋查詢」組裝化。
- **缺什麼**：定位窄（內部工具），不涉及大型系統架構視覺化、召喚程式模組或執行期監控。
- 來源：[低程式碼平台比較（smaple 整理）](https://smaple.tr/en/blog/no-code-low-code-platform-karsilastirma-en)、[低程式碼平台比較（Rayven）](https://www.rayven.io/blog/comparing-low-code-platforms)

### 13. Bubble

- **它做到哪裡**：最知名的無程式碼（no-code，完全不寫程式）網頁應用建造器，按應用計價。
- **強在哪**：讓非工程師也能獨立做出完整網頁應用。
- **缺什麼**：面向業務使用者而非工程師，幾乎不觸及程式碼關係、架構地圖或可觀測性；複雜應用會撞到平台天花板。
- 來源：[低程式碼平台比較（smaple）](https://smaple.tr/en/blog/no-code-low-code-platform-karsilastirma-en)、[No-Code/Low-Code 完整比較（designrush 等）](https://www.designrush.com/agency/software-development/trends/code-visualization-tools)

---

## 四、AI 編碼助手與生成式介面

> 白話：這一類最會「生成程式」，也最接近「用一句話召喚出功能」的味道。但它們給你的幾乎都是「平面文字檔」，沒有空間地圖、沒有平滑縮放，關係視覺化與容錯監控也很薄。

### 14. Cursor

- **它做到哪裡**：以 VS Code 為底改造的 AI 編碼編輯器。2025 年主打「多個自主代理（autonomous agents）平行作業」，能同時跑多條複雜的跨檔案重構，支援 Claude、Gemini、GPT 等多家最新模型。估值一度達百億美元等級，成長最快。
- **強在哪**：把「用自然語言驅動跨檔案修改」做到產品級，最接近「描述需求→召喚出對應改動」的體驗。
- **缺什麼**：主介面仍是「檔案＋文字差異」，缺一張可縮放、可綜觀的系統地圖（缺第 2、3 項）；對「執行期容錯與監控」基本不碰（缺第 4 項）。
- 來源：[2026 最佳 AI 程式編輯器（mindstudio）](https://www.mindstudio.ai/blog/best-ai-code-editors)、[Copilot vs Cursor（DigitalOcean）](https://www.digitalocean.com/resources/articles/github-copilot-vs-cursor)

### 15. v0（Vercel）

- **它做到哪裡**：把「文字／截圖」變成 React 元件與介面。預設輸出採 shadcn/ui（建在 Radix UI 上的可存取元件庫）、以 TypeScript 與 Next.js 為主。2025 起可匯入 GitHub 儲存庫、拉取環境變數、在沙箱（sandbox，指與外界隔離、出錯也不影響正式環境的試跑空間）裡組出較完整的應用。2026 年 2 月改為依複雜度計費的代幣（token）制。
- **強在哪**：生成式介面（generative UI）的標竿，「描述→可用前端元件」又快又準（截圖轉程式碼尤佳）。
- **缺什麼**：聚焦前端介面，不是完整應用、更不是系統架構工具；緊綁 Vercel／Next.js 生態；不畫關係、不監控。
- 來源：[v0 是什麼（MindStudio）](https://www.mindstudio.ai/blog/what-is-vercel-v0)、[Vercel v0 評測 2025（Trickle）](https://trickle.so/blog/vercel-v0-review)、[v0 評測 2026（Taskade）](https://www.taskade.com/blog/v0-review)

### 16. Replit（含 Replit Agent）

- **它做到哪裡**：瀏覽器內的協作 IDE。2025 年推出 Replit Agent，能從一句自然語言描述出發，規劃架構、寫碼、裝相依套件、執行、除錯、部署，全程在雲端瀏覽器完成。
- **強在哪**：把「想法→可上線應用」的端到端流程整包在一個瀏覽器環境，門檻極低。
- **缺什麼**：強在「快速生成與部署」，但系統關係視覺化、多粒度縮放、深入的執行期可觀測性都不是重點。
- 來源：[AI 編碼工具比較（SoftwareSeni）](https://www.softwareseni.com/ai-coding-tools-compared-cursor-github-copilot-bolt-and-replit-agent/)、[AI IDE 風潮（Medium, Adnan Masood）](https://medium.com/@adnanmasood/inside-the-ai-ide-boom-how-cursor-copilot-and-replit-are-redefining-the-craft-of-code-fe0c4e8ac431)

### 17. GitHub Copilot 生態（Workspace → Coding Agent / Agent Mode）

- **它做到哪裡**：GitHub Copilot Workspace（瀏覽器內把一則 GitHub Issue 變成規格→計畫→程式改動→PR）的技術預覽已於 **2025 年 5 月 30 日正式退場（sunset）**。其經驗被重建為兩條產品線：(a)「Coding Agent（程式代理）」於 2025 年 9 月對所有付費用戶正式上線（GA），在雲端非同步把 Issue 變成 PR；(b)「Agent Mode（代理模式）」在 IDE 內即時、有人在環中（human-in-the-loop）地協作，仍在用、未被棄用。Copilot 自家擴充（Extensions）已於 2025 年改以 MCP 取代。
- **強在哪**：與 GitHub 流程（Issue、PR、CI）深度整合，「從問題到合併」的自動化最成熟；背靠最大程式碼托管平台。
- **缺什麼**：互動仍以文字、Issue、PR 差異為主，沒有「可縮放的系統空間地圖」；關係視覺化與執行期監控不在核心。
- 來源：[Copilot Workspace 退場與重建（Java Code Geeks）](https://www.javacodegeeks.com/2026/02/github-copilot-workspace-the-agentic-era.html)、[GitHub Copilot 功能（官方文件）](https://docs.github.com/en/copilot/get-started/features)、[Copilot 政策支援 IDE 代理模式（GitHub Changelog）](https://github.blog/changelog/2025-11-03-github-copilot-policy-now-supports-agent-mode-in-the-ide/)、[棄用 App 型 Copilot 擴充（GitHub Changelog）](https://github.blog/changelog/2025-09-24-deprecate-github-copilot-extensions-github-apps/)

---

## 五、語意縮放／大畫布介面

> 白話：這一類專門做「第 3 項：多粒度檢視」——把整個世界放在一張無限大、可一路縮放的畫布上。它們有最好的「空間感」，但跟「真實程式碼」幾乎沒有連結。

### 18. Eagle Mode

- **它做到哪裡**：一個真正的「可縮放使用者介面（ZUI）」實驗作，由 Oliver Hamann 開發（開源）。整個系統是一個「虛擬宇宙」，所有東西——檔案管理器、各類檔案檢視器、遊戲、碎形（fractal，指放大後不斷出現相似結構的圖形）——都靠「無限縮放」進出；附帶可開發此類 ZUI 的 C++ 工具箱 API。
- **強在哪**：把「靠縮放抵達一切」這個理念做到極致，是「語意縮放／無限畫布」最純粹的概念驗證；證明「平滑無斷層地從巨觀到微觀」在技術上可行。
- **缺什麼**：是研究／嘗鮮性質，非主流生產工具；與軟體開發、程式碼關係、團隊協作、監控全部脫鉤。它有「空間」但沒有「程式內容與關係」。
- 來源：[Eagle Mode GitHub](https://github.com/fromelicks/eaglemode)、[Eagle Mode：實用的 ZUI（Linux Magazine）](https://www.linux-magazine.com/Online/Blogs/Off-the-Beat-Bruce-Byfield-s-Blog/Eagle-Mode-A-practical-Zoomable-User-Interface)

### 19. tldraw

- **它做到哪裡**：現代化白板與「無限畫布軟體開發套件（SDK）」，以 React 為核心，逾四萬顆 GitHub 星。內建縮放、形狀、箭頭、便利貼、即時協作，並有「老鷹之眼（eagle vision / eagle eye）」快速縮放：可一鍵縮到 5%、出現一個可移動的取景框（viewport brush），放開即跳回選定區域。
- **強在哪**：把「無限畫布＋語意縮放」做成可嵌入的開發套件，是「想自建大畫布介面」的最佳基礎；「老鷹之眼」正是多粒度導航的好範例。
- **缺什麼**：它是「畫布引擎」而非「懂程式碼的工具」，本身不理解程式關係、不召喚模組、不監控；要它變成開發者地圖，得自己在上面蓋一整層。
- 來源：[tldraw 官網](https://tldraw.dev/)、[tldraw 相機系統文件](https://tldraw.dev/sdk-features/camera)、[Eagle vision 鳥瞰視角 PR #4215](https://github.com/tldraw/tldraw/pull/4215)、[Miro vs tldraw](https://tldraw.dev/blog/miro-vs-tldraw)

### 20. Miro

- **它做到哪裡**：業界最大的協作白板，逾八千萬使用者；無限畫布、2500＋ 範本、心智圖、流程圖、看板、100＋ 整合。
- **強在哪**：協作與範本生態最成熟，是「團隊在大畫布上一起想事情」的標準工具。
- **缺什麼**：通用白板，不懂程式碼、不連動真實系統、不監控執行；縮放偏「視覺大小」而非「語意層級」。
- 來源：[Miro vs tldraw（tldraw 觀點）](https://tldraw.dev/blog/miro-vs-tldraw)、[Excalidraw 替代品 5 選](https://sliplane.io/blog/5-awesome-excalidraw-alternatives)

---

## 六、可觀測性與監控視覺化

> 白話：這一類就是「第 4 項：容錯監控」的主場——系統跑起來之後，看它健不健康、哪裡慢、哪裡掛。它們最會「邊跑邊看」，但跟「你寫程式的當下」完全是兩個世界。

### 21. Datadog

- **它做到哪裡**：最全面的「軟體即服務（Software as a Service，簡稱 SaaS，指租用、不自建的雲端軟體）」可觀測性平台，指標、日誌、追蹤、真實用戶監控（RUM）、合成監控、資料庫監控、安全全包；裝一個代理程式（agent）即可蒐集指標、追蹤、日誌，送上雲端統一分析，並有 AI 輔助關聯。能自動畫「服務地圖」與「分散式追蹤」。
- **強在哪**：開箱即用、一站式，把「系統的執行期關係（服務地圖）」與「請求足跡（追蹤）」自動視覺化——這正是動態版的「關係視覺化＋容錯監控」。
- **缺什麼**：只看「執行起來之後」的世界，跟「設計／撰寫程式的當下」斷開；費用高，且與「召喚模組、改程式」毫無交集。
- 來源：[Datadog vs Grafana（SigNoz）](https://signoz.io/blog/datadog-vs-grafana/)、[最佳可觀測性平台（Augment Code）](https://www.augmentcode.com/tools/best-observability-platforms)

### 22. Grafana（含 LGTM+ 堆疊）

- **它做到哪裡**：開源的視覺化與儀表板層，是「自己組裝監控堆疊」的核心介面。搭配 Loki（日誌）、Tempo（追蹤）、Mimir（指標）、Pyroscope（效能剖析）組成可組合（composable）的觀測架構；2025 年起所有大廠都支援 OpenTelemetry（開放遙測，簡稱 OTel，指一套廠商中立的遙測資料標準），成為遙測資料的「共同語言」。
- **強在哪**：開源、彈性極高、可自由拼裝；把各種執行期訊號畫成儀表板的能力是標準配備。
- **缺什麼**：是「組裝（build）」而非「開箱（buy）」，要自己拼後端；同樣只服務執行期，不碰開發當下、不召喚模組、不畫程式碼結構。
- 來源：[Grafana 官網](https://grafana.com/)、[Datadog vs Grafana（SigNoz）](https://signoz.io/blog/datadog-vs-grafana/)、[最佳可觀測性平台（Augment Code）](https://www.augmentcode.com/tools/best-observability-platforms)

---

## 七、四大核心能力：市場現況與最大空白

> 白話：把上面所有家放回我們在乎的四件事上打分，會發現一個清楚的圖像——每件事都「有人做」，但**沒有任何一家把四件事縫在同一個介面裡**，而且其中兩件事根本沒人認真做整合。

### 能力對照總表

| 核心能力 | 誰最接近 | 市場做到哪裡 | 最大空白 |
|---|---|---|---|
| **1. 隨時召喚模組**（想到功能就把對應程式積木叫到面前） | 節點式（n8n、Node-RED、Blueprints）、低程式碼（OutSystems）、AI 編碼（Cursor、v0、Replit） | 能拖拉「平台自家積木」或用自然語言「生成新程式」。 | 沒有人能對「任意既有程式庫」做「依語意即時召喚出真實的程式模組到畫布上」。召喚對象不是「你現有的程式」，而是「平台的積木」或「新生成的碼」。**空白大。** |
| **2. 關係視覺化**（誰呼叫誰、誰依賴誰畫成圖） | Sourcegraph（語意圖譜）、CodeSee（檔案依賴）、CodeScene／CodeCharta、Structurizr／IcePanel（手繪）；執行期則為 Datadog 服務地圖 | 靜態關係（依賴、引用）與動態關係（服務地圖）各自都有成熟解。 | 兩個世界互不相通：「靜態程式碼關係」與「執行期服務關係」沒有人合成同一張圖；且少有工具讓你在「同一畫布」上同時看設計、程式、執行。**空白中等偏大。** |
| **3. 多粒度檢視**（像地圖一路平滑縮放看對的細節） | Eagle Mode、tldraw、Miro（純畫布）；C4／IcePanel（分層鑽入） | 「空間縮放」由畫布工具做到極致；「分層架構」由 C4 工具做到。 | 兩者沒有結合到「真實程式碼」：畫布工具不懂程式、C4 工具不會自動從程式長出來。沒有人提供「對真實程式庫的、平滑無斷層的語意縮放」。**空白大。** |
| **4. 漸進式增強容錯監控**（邊跑邊長大、壞了不全垮、即時示警） | Datadog、Grafana（執行期）；OutSystems（平台內建營運） | 執行期的監控、追蹤、告警極成熟。 | 監控與「開發當下、與系統地圖」完全脫節——你在儀表板看到紅燈，要自己跳回程式碼找對應位置。沒有人把「監控訊號」直接疊回「可召喚、可縮放的程式地圖」上。**空白大。** |

### 用一張圖看「誰守哪一塊、中間沒人接」

```mermaid
graph TB
  subgraph 召喚["1 隨時召喚模組"]
    A1[節點式 / 低程式碼 / AI編碼<br/>但只召喚平台積木或新生成碼]
  end
  subgraph 關係["2 關係視覺化"]
    B1[Sourcegraph / CodeSee 靜態]
    B2[Datadog 服務地圖 動態]
  end
  subgraph 粒度["3 多粒度檢視"]
    C1[Eagle Mode / tldraw / Miro 空間]
    C2[C4 / IcePanel 分層]
  end
  subgraph 監控["4 容錯監控"]
    D1[Datadog / Grafana 執行期]
  end

  A1 -. 斷層：召喚的不是你真實的程式 .- B1
  B1 -. 斷層：靜態與動態關係互不相通 .- B2
  C1 -. 斷層：畫布不懂程式 / 分層不從程式長出來 .- C2
  D1 -. 斷層：監控跟開發當下與地圖脫節 .- B2

  結論((最大機會：把四塊縫進<br/>同一張可召喚 可縮放<br/>連到真實程式碼與執行期的地圖))
  A1 --> 結論
  B2 --> 結論
  C2 --> 結論
  D1 --> 結論
```

### 一句話總結每塊空白（白話）

- **召喚**：市面上能「拖出積木」或「生成新碼」，但沒人能「把你現有大型程式庫裡真實的某個模組，依語意即時叫到面前」。
- **關係**：靜態（程式碼）與動態（服務）兩張關係圖各做各的，沒人把它們疊成同一張、再連回畫布。
- **粒度**：最好的語意縮放都長在「不懂程式的白板」上；最好的分層架構都是「手畫、不連動程式」的。把「平滑縮放」真正接到「真實程式碼」上，是公開的空地。
- **監控**：執行期儀表板極強，但永遠是「另開一個畫面」，沒人把紅燈直接點亮在「你正在看與召喚程式的那張地圖」上。

> **整體結論（白話）**：四大能力市場上「分項都有強者」，但「合在一張、且綁定真實程式碼與執行期」這件事是無人區。最大的市場空白，是把「召喚 × 關係 × 縮放 × 監控」整合進「同一個、貼著真實程式庫呼吸的可縮放地圖」——這正是潛在差異化所在。

---

## 附註：誠信與限制

- 本檔所有產品功能與事件均以上方標註網址為依據。標「推測待查」者（如 CodeSee 近期營運活躍度）尚未取得權威來源，後續可再查證。
- 「估值、使用者數」等數字隨時間變動，引用日期約為 2025–2026 年公開資料；如需立案決策請以最新一手資料覆核。
- 本調查為第二輪獨立進行，未參考任何第一輪既有檔案。
