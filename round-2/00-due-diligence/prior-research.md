# 既有研究與技術盤點：站在巨人肩膀上，看清還缺哪一塊

> 本檔為第二輪（round-2）獨立調查，與第一輪互不參照。所有來源皆經實際查證並附網址；查不到或無法確證者一律標「推測待查」。

## 先用白話講清楚這份文件在做什麼

想像我們要做一套工具，能把一個大型軟體系統「畫成一張看得懂、又能放大查細節的活地圖」，並且這張地圖不只反映「當初設計時想長成的樣子」，還能反映「實際跑起來的真實情況」，甚至能「故意搗亂一下，看它撐不撐得住」。

這件事其實牽涉到一群已經被研究了三十年的成熟學問——把資料畫成圖、放大時顯示更多語意、在一堆連線裡看出脈絡、把系統的真實行為量出來、刻意製造故障來驗證韌性。我們不需要從零發明，這些都是可以「踩著前人肩膀」往上爬的地基（成熟理論與函式庫）。

這份文件做三件事：

1. **盤點地基**：把跟本主題相關的學術理論、設計模式、開源函式庫一一列出，並說清楚它們各自解決了什麼問題。
2. **對應四大核心能力**：把這些地基歸位到我們要做的四種核心能力上，指出每一種能力「有哪些現成的巨人可以站」。
3. **誠實標出缺口**：指出哪些地方前人還沒解決好、是我們真正要動腦補上的「研究缺口」（research gap，指學界與業界尚無成熟解法、需要我們自己創新的部分）。

### 名詞先講白話（每個術語第一次出現都會解釋）

為了不讓你被一堆英文縮寫淹沒，先把全篇會反覆出現的硬名詞用白話說一遍：

- **軟體視覺化（Software Visualization）**：把看不見摸不著的程式碼與系統結構，畫成人眼能看的圖形（例如把每個檔案畫成一棟房子）。
- **節點連線圖（Node-Link Diagram）**：用「圓點代表東西、線代表關係」的方式畫圖，是最常見的關係圖畫法。
- **圖佈局（Graph Layout）**：決定「每個圓點該擺在畫面哪個位置、線怎麼走」的演算法。擺得好就清楚，擺不好就一團亂麻。

---

## 我們鎖定的「四大核心能力」是什麼

本輪沒有可讀的第二輪需求書來明訂這四項能力（依隔離規範，第一輪檔案一律不讀）。因此這四項能力是**從本主題的技術線索本身推導出來的**（屬合理推論，非既有文件明文，標示「推論」）。題目給的關鍵字——語意縮放、焦點＋脈絡、力導向佈局、邊綑綁、城市隱喻、漸進式揭露、架構即程式碼、C4、確定性佈局函式庫、可觀測性、混沌工程——自然分成四群，正好對應四種能力：

```mermaid
mindmap
  root((軟體系統<br/>活地圖工具))
    能力一 看得懂的視覺呈現與導覽
      語意縮放
      焦點+脈絡
      力導向佈局
      邊綑綁
      城市隱喻
      漸進式揭露
      ELK / Graphviz
    能力二 架構即真相來源
      架構即程式碼
      C4 模型
      Structurizr DSL
      確定性佈局
    能力三 系統的真實運行洞察
      可觀測性
      指標 日誌 追蹤
      OpenTelemetry
      分散式追蹤
    能力四 韌性的主動驗證
      混沌工程
      Chaos Monkey
      故障注入
      穩態假設
```

- **能力一：看得懂的視覺呈現與導覽（Visualization & Navigation）**——把大系統畫成不會看到頭暈的圖，而且能放大縮小、聚焦某處又不迷失全局。
- **能力二：架構即真相來源（Architecture as Source of Truth）**——讓「系統長什麼樣」這件事有一份可版本控管、可自動產圖的權威定義，而不是散落在過時的投影片裡。
- **能力三：系統的真實運行洞察（Runtime Observability）**——不只看設計圖，還能量出系統實際跑起來的行為（誰呼叫誰、哪裡慢、哪裡錯）。
- **能力四：韌性的主動驗證（Resilience Validation）**——主動製造一點可控的故障，提前確認系統在出事時撐得住。

下面逐一盤點。

---

## 能力一：看得懂的視覺呈現與導覽

### 白話導讀

這一塊要解決的核心痛點是：**東西一多，圖就亂**。一個大型系統有上千個檔案、上萬條依賴關係，硬畫成節點連線圖就是一坨「義大利麵」（hairball，業界對糾纏成團、看不出結構的圖的戲稱）。前人累積了大量方法，就是要讓「多」仍然「看得懂」。

### 可以站的巨人（成熟理論與函式庫）

#### 1. 視覺資訊尋求箴言（Visual Information-Seeking Mantra）——整個領域的總綱

這是這個領域最被引用的一句設計指導原則，白話就是「**先給全貌、再讓人放大過濾、最後才按需給細節**」（Overview first, zoom and filter, then details-on-demand）。由 Ben Shneiderman 在 1996 年的論文〈The Eyes Have It〉提出，至今被引用超過八千次。它幾乎是「語意縮放」「漸進式揭露」「焦點＋脈絡」這幾個技巧背後的共同哲學祖宗。

來源：[InfoVis-Wiki: Visual Information-Seeking Mantra](https://infovis-wiki.net/wiki/Visual_Information-Seeking_Mantra)、[The Eyes Have It 介紹](https://jtr13.github.io/cc21/ben-shneidermans-visualization-mantra.html)

#### 2. 焦點＋脈絡與縮放介面（Focus+Context / Overview+Detail / Zooming）——已有權威綜述

「焦點＋脈絡」（Focus+Context，指畫面同時呈現「正在看的細節」與「周圍的全局脈絡」，例如魚眼鏡頭中央放大、邊緣縮小）這一整類技巧，已有 Cockburn、Karlson、Bederson 三人在《ACM Computing Surveys》（2008，計算機學會的權威綜述期刊）發表的回顧論文，系統性地把「總覽＋細節」「縮放」「焦點＋脈絡」三大類介面整理清楚。這代表我們在這塊**不必重新摸索分類，可直接引用成熟框架**。

來源：[A review of overview+detail, zooming, and focus+context interfaces (ACM Computing Surveys)](https://dl.acm.org/doi/10.1145/1456650.1456652)、[全文 PDF](https://faculty.cc.gatech.edu/~stasko/7450/Papers/cockburn-surveys08.pdf)

#### 3. 語意縮放（Semantic Zoom）——理論與發源系統都有

「語意縮放」指放大時不只是「圖變大」，而是「顯示出更細的語意內容」（例如地圖放大時，國界變成省界、再變成街道）。這概念由 Bederson 與 Hollan 提出，最早的可縮放介面實作是 Perlin 與 Fox 在 1993 年的 Pad 系統。這是一個有明確學術根源、可直接沿用的概念。

來源：[ACM Computing Surveys 綜述（同上，內含語意縮放章節）](https://faculty.cc.gatech.edu/~stasko/7450/Papers/cockburn-surveys08.pdf)

#### 4. 漸進式揭露（Progressive Disclosure）——有明確定義與權威背書

「漸進式揭露」指「**先只給少數常用功能，進階或少用的功能藏到下一層**」，以降低初學者的認知負擔。由 Jakob Nielsen（Nielsen Norman Group 共同創辦人，使用者體驗領域的權威機構）於 1995 年提出，他本人稱之為「至今最好的互動設計技巧之一」。這跟語意縮放是一體兩面：一個管「空間上由粗到細」，一個管「功能上由淺入深」。

來源：[Progressive Disclosure - Nielsen Norman Group](https://www.nngroup.com/articles/progressive-disclosure/)

#### 5. 樹狀圖（Treemap）——城市隱喻的演算法地基

「樹狀圖」指用「把一個大矩形不斷切成小矩形」的方式，把有層級的資料（例如資料夾包子資料夾）塞滿整個畫面、100% 利用空間。由 Brian Johnson 與 Ben Shneiderman 在 1991 年提出，當初的動機很生活化——他們實驗室一顆 80MB 硬碟被 14 個人共用，想看「到底誰把空間吃光了」。這個演算法正是後面「城市隱喻」用來排列「街區」的底層方法。

來源：[Tree-Maps 原始論文 PDF (Johnson & Shneiderman, 1991)](https://www.cs.umd.edu/~ben/papers/Johnson1991Tree.pdf)、[Treemap 歷史頁](https://www.cs.umd.edu/hcil/treemap-history/)

#### 6. 城市隱喻 / CodeCity（Code City Metaphor）——有實作、有實證

「城市隱喻」指把軟體系統畫成一座 3D 城市：每個類別（class，物件導向程式裡的一種程式單位）是一棟建築，每個套件（package，一組相關類別的集合）是一個街區；建築的高度代表方法數量、底面積代表屬性數量。這就是 Richard Wettel 與 Michele Lanza 的 CodeCity 系統。關鍵價值在於它**有實證**：他們在三國四地、為期四個月的對照實驗中證明，用城市隱喻能讓任務正確率顯著提升、完成時間顯著下降。這是少數「不只好看、還有科學證據支持有效」的視覺化方法。

來源：[CodeCity: 3D visualization of large-scale software (Semantic Scholar)](https://www.semanticscholar.org/paper/CodeCity:-3D-visualization-of-large-scale-software-Wettel-Lanza/2592cfed78d4c610b9055f4c45d71d2cfa020749)、[Software systems as cities: a controlled experiment](https://www.semanticscholar.org/paper/Software-systems-as-cities:-a-controlled-experiment-Wettel-Lanza/006660d48903b216bf5f04cf47347f442c159265)

#### 7. 力導向佈局（Force-Directed Layout）——畫關係圖的標準起手式

「力導向佈局」指把圖的擺放想像成一套物理彈簧系統：有連線的點互相吸引、所有點互相排斥，讓它自己「彈到」一個比較均衡好看的位置。這是畫「沒有明確層級的關係網」最常用、最直覺的方法，幾乎每個視覺化函式庫（如 D3.js）都內建。

來源（與邊綑綁同篇脈絡）：[Force-Directed Edge Bundling for Graph Visualization (Holten, 2009)](https://onlinelibrary.wiley.com/doi/10.1111/j.1467-8659.2009.01450.x)

#### 8. 邊綑綁（Edge Bundling）——專治「線太多看不清」

「邊綑綁」指把走向相近的多條連線，像「整理電線」一樣綁成一束，藉此大幅減少視覺雜亂、讓人看出「高層次的流向」。兩個里程碑：Holten 的**階層式邊綑綁**（Hierarchical Edge Bundling，2006，靠樹狀層級找共同祖先、畫曲線把線綁起來），以及 Holten 與 van Wijk 的**力導向邊綑綁**（Force-Directed Edge Bundling，2009，把每條線當成可互相吸引的彈簧，不需要事先有層級）。後者有現成的 JavaScript 實作（d3.ForceBundle）。也有較新的改良「Edge-Path Bundling」處理「綁太兇反而誤導」的問題。

來源：[Force-Directed Edge Bundling (Holten & van Wijk, 2009)](https://onlinelibrary.wiley.com/doi/10.1111/j.1467-8659.2009.01450.x)、[d3.ForceBundle 實作](https://github.com/upphiminn/d3.ForceBundle)、[Edge-Path Bundling (2021)](https://arxiv.org/pdf/2108.05467)

#### 9. 確定性圖佈局函式庫（ELK、Graphviz）——可直接用的工程地基

「確定性」指**同樣的輸入永遠畫出同樣的圖**（不會每次重畫位置都亂跑），這對「架構圖要能版本控管、要能做差異比對」極為重要。兩大成熟函式庫：

- **Graphviz**：老牌的圖形可視化工具，以 DOT 這種文字格式描述圖、自動排版。
- **Eclipse Layout Kernel（ELK，Eclipse 佈局核心）**：一套可插拔的自動佈局基礎建設，旗艦演算法 ELK Layered 採用 **Sugiyama 分層法**（Sugiyama, Tagawa, Toda 於 1981 年提出，把有方向的階層結構分層擺放，適合資料流圖、流程圖、依賴圖），可用超過 140 個選項細調；並有純 JavaScript 版 elkjs 可在瀏覽器跑。Sugiyama 法的五個處理階段（破環、分層、減少交叉、放置節點、佈線）已是教科書級的標準流程。

來源：[The Eclipse Layout Kernel (arXiv 2311.00533)](https://ar5iv.labs.arxiv.org/html/2311.00533)、[ELK Layered 演算法說明](https://deepwiki.com/eclipse-elk/elk/2.1-layered-layout-algorithm)、[elkjs](https://github.com/kieler/elkjs)

### 能力一的成熟度地圖

```mermaid
flowchart LR
    A[視覺資訊尋求箴言<br/>總綱哲學] --> B[焦點+脈絡<br/>已有權威綜述]
    A --> C[語意縮放<br/>有理論+發源系統]
    A --> D[漸進式揭露<br/>有定義+權威背書]
    E[樹狀圖<br/>1991 已成熟] --> F[城市隱喻 CodeCity<br/>有實作+對照實驗實證]
    G[力導向佈局<br/>函式庫標配] --> H[邊綑綁<br/>有多代演算法+JS實作]
    I[ELK / Graphviz<br/>確定性佈局生產級函式庫]
    style F fill:#cfc
    style B fill:#cfc
    style I fill:#cfc
```

### 尚未解決的研究缺口（能力一）

- **3D 城市隱喻在 2D 螢幕的導覽負擔**：CodeCity 雖有實證，但 3D 視角在一般螢幕上有遮擋、迷路、操作笨重的老問題；如何把它的優點搬到輕量、好操作的 2D 或 2.5D，仍是開放問題（推論，並有 VR 延伸研究如 SecCityVR 試圖解此問題，待進一步查證）。
- **語意縮放與架構語意的對應規則沒有標準**：放大時「該多顯示什麼語意層級」目前多靠人手工設計，缺乏一套「從架構模型自動推導各縮放層級內容」的通用規則（研究缺口，推測待查）。
- **超大圖（十萬節點以上）的即時佈局＋邊綑綁效能**：現有演算法在規模拉到很大時，互動順暢度與佈局品質難以兼顧，仍是活躍的研究前沿。

---

## 能力二：架構即真相來源

### 白話導讀

這一塊要解決的痛點是：**架構圖總是過期、跟程式碼對不上**。傳統做法是工程師手畫一張漂亮的投影片，幾個月後程式改了、圖沒改，圖就騙人。解法的方向是把「系統長什麼樣」寫成**可版本控管、可自動產圖的文字定義**——這就是「架構即程式碼」。

### 可以站的巨人

#### 1. C4 模型（C4 Model）——輕量、分層、業界廣泛採用

「C4」指用四個由粗到細的層級來描述軟體架構：**情境（Context，系統與外部世界的關係）→ 容器（Container，可獨立部署的執行單元，如某個應用程式或資料庫）→ 元件（Component，容器內部的主要模組）→ 程式碼（Code，最細的類別層級）**。由軟體架構師 Simon Brown 在 2006–2011 年間，基於 UML（統一塑模語言，一種老牌的軟體設計圖標準）與 4+1 視圖模型發展而成。它最大的好處是**輕量、好上手、層級分明**，正好天然對應能力一的「語意縮放」——每放大一層就是 C4 的下一級。

來源：[C4 model 官網](https://c4model.com/)、[C4 model - Wikipedia](https://en.wikipedia.org/wiki/C4_model)

#### 2. Structurizr 與「模型即程式碼」（Models as Code）——有現成 DSL 與工具鏈

Structurizr 是 Simon Brown 本人做的工具，提供一套**領域專用語言**（DSL，Domain Specific Language，指為某個特定領域量身打造的小型程式語言），讓你用文字把架構模型寫成程式碼，再從同一份模型**自動生成多種圖**。產出的圖可互動（放大縮小）、可內嵌、自帶圖例。這是「架構即程式碼」最具代表性、可直接借鏡或整合的工具鏈。

來源：[Structurizr 官網](https://structurizr.com/)、[C4 與 diagrams as code（Simon Brown）](https://dev.to/simonbrown/diagramming-distributed-architectures-with-the-c4-model-51cm)

#### 3. 文字轉圖工具生態（Mermaid、PlantUML、Graphviz/DOT）——確定性產圖

把文字描述變成圖的工具已經很成熟：Mermaid（Markdown 友善、本檔即用它畫圖）、PlantUML、以及前述 Graphviz 的 DOT。它們的共同價值是**確定性**——同一份文字永遠產出同一張圖，可進版本控管、可做差異比對（diff）。

來源（Graphviz/ELK 確定性，同能力一）：[ELK 論文](https://ar5iv.labs.arxiv.org/html/2311.00533)

### 能力二與能力一的天然咬合

```mermaid
flowchart TB
    subgraph 能力二 架構即真相
      C4L1[C4 第1層 情境]
      C4L2[C4 第2層 容器]
      C4L3[C4 第3層 元件]
      C4L4[C4 第4層 程式碼]
    end
    subgraph 能力一 語意縮放
      Z1[縮放層級 1 全貌]
      Z2[縮放層級 2]
      Z3[縮放層級 3]
      Z4[縮放層級 4 細節]
    end
    C4L1 -.對應.-> Z1
    C4L2 -.對應.-> Z2
    C4L3 -.對應.-> Z3
    C4L4 -.對應.-> Z4
```

> 白話：C4 的四層剛好可以一層對一個縮放層級。這代表「能力二」和「能力一」不是兩件事，而是同一件事的「資料面」與「呈現面」——這是本工具最重要的一個可站立的結構性巨人。

### 尚未解決的研究缺口（能力二）

- **設計圖與真實程式碼的自動對齊與漂移偵測**：架構即程式碼解決了「設計有沒有版本控管」，但**沒解決「設計跟實際程式碼是否一致」**。這正是學界所謂的「架構侵蝕／架構漂移」（Architecture Erosion / Drift，指實作隨時間偏離原設計，系統品質悄悄劣化）。
  - 已有的地基：**反射模型（Reflexion Model，指把人工定義的高層架構，與從程式碼自動抽出的實際結構做比對，標出哪裡不一致）**、來源碼查詢語言（SCQL）、依賴結構矩陣（DSM）三種靜態分析法。
  - 缺口：把「漂移偵測」做到**即時、自動、且直接畫在那張活地圖上**（讓人一眼看到「這條連線是違規的、設計裡沒有」），仍未有成熟、好用的整合方案。
  - 來源：[Architecture Conformance 概覽 (ScienceDirect)](https://www.sciencedirect.com/topics/computer-science/architecture-conformance)、[Detecting deviations using architecture view-based drift analysis](https://www.sciencedirect.com/science/article/pii/S0920548923000557)
- **多種真相來源的合一**：設計模型、靜態程式碼、執行期行為（能力三）三者各說各話時，如何協調成「一份可信地圖」，缺乏公認方法（研究缺口）。

---

## 能力三：系統的真實運行洞察

### 白話導讀

設計圖再準，也只是「應該長這樣」；這一塊要回答的是「**它實際跑起來到底怎麼動**」——誰呼叫了誰、哪條路徑很慢、哪裡在報錯。這就是「可觀測性」。它的價值是讓那張架構地圖**從靜態藍圖變成會呼吸的活地圖**（連線會隨真實流量發亮、變粗、變紅）。

### 可以站的巨人

#### 1. 可觀測性三支柱（Three Pillars of Observability）——已是業界共識框架

「可觀測性」（Observability，指從系統對外吐出的資料，反推它內部健康狀況的能力）公認建立在三種資料上：

- **指標（Metrics）**：一段時間內的數字摘要，給你「快照式」的健康概況（如吞吐量、錯誤率、延遲）。
- **日誌（Logs）**：帶時間戳的事件訊息，記錄「某個時刻發生了什麼」。
- **追蹤（Traces）**：把一個請求「從頭到尾經過哪些元件」串成一條路徑，這對畫「誰呼叫誰」的活地圖最關鍵。

來源：[Three Pillars of Observability (IBM)](https://www.ibm.com/think/insights/observability-pillars)、[Observability primer (OpenTelemetry)](https://opentelemetry.io/docs/concepts/observability-primer/)

#### 2. OpenTelemetry（OTel）——一次埋點、到處可用的開放標準

OpenTelemetry 是一套開放標準，用**同一組 API、SDK 與資料格式**涵蓋指標、日誌、追蹤三者，外加一個 Collector（收集器，負責接收、處理、取樣、轉送遙測資料）。它的戰略價值是：你只要對著 OTel 埋一次點，就能自由切換或同時接多個後端，不必重寫。這是把「真實運行資料」餵進我們地圖最該採用的標準介面。

來源：[OpenTelemetry observability primer](https://opentelemetry.io/docs/concepts/observability-primer/)

#### 3. 分散式追蹤（Distributed Tracing）——有奠基論文 Dapper

「分散式追蹤」指在由很多小服務組成的系統裡，追一個請求一路傳遞的完整旅程。奠基之作是 Google 在 2010 年發表的 **Dapper** 論文（Google 內部的分散式追蹤基礎設施），後續的 OpenTelemetry 追蹤模型基本承襲其概念。這給了我們「把執行期呼叫關係自動抽成圖」的理論與工程依據。

來源：[OpenTelemetry primer（含 Dapper 緣由）](https://opentelemetry.io/docs/concepts/observability-primer/)

### 能力三如何餵養活地圖

```mermaid
flowchart LR
    APP[執行中的系統] -->|OpenTelemetry 埋點| OTEL[OTel Collector]
    OTEL --> M[指標]
    OTEL --> L[日誌]
    OTEL --> T[追蹤]
    T -->|抽出 誰呼叫誰| GRAPH[活地圖的連線]
    M -->|延遲/錯誤率| STYLE[連線變粗/變紅]
    L -->|事件細節| DOD[details-on-demand 按需細節]
    GRAPH --> MAP[(會呼吸的架構地圖)]
    STYLE --> MAP
    DOD --> MAP
```

### 尚未解決的研究缺口（能力三）

- **「執行期實測圖」與「設計期架構圖」的自動疊合**：追蹤資料能畫出「實際呼叫圖」，C4/架構即程式碼能畫出「設計圖」，但**把兩者疊在同一張圖、自動標出落差**（哪些設計裡的連線沒被用到、哪些實際連線設計裡根本沒有），尚無成熟通用解（研究缺口；與能力二的漂移偵測互相呼應）。
- **追蹤資料的取樣偏誤**：為了省成本，追蹤通常只抽樣一部分請求，導致活地圖可能漏掉罕見但重要的路徑；如何在「成本」與「完整性」間取得保證，仍是開放問題。
- **遙測資料的視覺化規模問題**：高流量系統每秒產生海量追蹤，如何即時聚合成「人看得懂的一張圖」而非又一坨義大利麵，需要能力一的聚合與邊綑綁技術配合，整合方案尚不成熟。

---

## 能力四：韌性的主動驗證

### 白話導讀

前三項能力讓我們「看清楚」系統；這一項更進一步——**主動戳它一下，看它會不會倒**。與其等半夜真的出事，不如在可控情況下故意製造故障（關掉一台機器、注入延遲），提前發現脆弱點。這就是「混沌工程」。對我們的地圖而言，它的價值是：地圖不只能顯示「現在的樣子」，還能模擬並驗證「出事時會怎樣」。

### 可以站的巨人

#### 1. 混沌工程原則（Principles of Chaos Engineering）——有正式定義與四大進階原則

混沌工程的正式定義（出自 principlesofchaos.org）是：「**在系統上做實驗，以建立對系統能在生產環境的動盪條件下持續運作的信心**」（Chaos Engineering is the discipline of experimenting on a system in order to build confidence in the system's capability to withstand turbulent conditions in production）。其四大進階原則為（逐條白話＋原文）：

1. **圍繞「穩態行為」建立假設**（Build a Hypothesis around Steady State Behavior）——先定義「系統正常時長怎樣」（用吞吐量、錯誤率、延遲等看得到的輸出衡量），再假設「就算搗亂，這些指標也該維持」。
2. **模擬真實世界的事件**（Vary Real-world Events）——注入的故障要像真的會發生的事（硬體故障、軟體出錯、流量暴衝），而不是不切實際的情境。
3. **在生產環境跑實驗**（Run Experiments in Production）——直接在真實系統與真實流量上測，才能抓到真實行為。
4. **自動化並持續執行**（Automate Experiments to Run Continuously）——讓實驗能自動、持續地跑，而非偶爾手動測一次。

來源：[Principles of Chaos Engineering](https://principlesofchaos.org/)

#### 2. Chaos Monkey 與 Simian Army——有真實工具與血統

Chaos Monkey 是 Netflix 在 2011 年發明的工具，做法簡單粗暴：**隨機關掉生產環境裡的機器**，看其餘系統撐不撐得住。它背後的信念是「雲端基礎設施本來就會故障，與其逃避，不如把故障當常態來練習」。它後來擴充成一整套 **Simian Army（猴子軍團）**，包括模擬整個資料中心區域失效的「Chaos Kong」、以及讓服務間請求刻意失敗的「故障注入測試（FIT，Failure Injection Testing）」。這給我們「韌性驗證該怎麼設計實驗」一套經過大規模實戰驗證的範本。

來源：[Chaos engineering - Wikipedia](https://en.wikipedia.org/wiki/Chaos_engineering)、[Chaos Engineering (arXiv 1702.05843)](https://arxiv.org/pdf/1702.05843)

### 能力四與前三項的關係

```mermaid
flowchart LR
    MAP[(架構活地圖)] -->|挑出關鍵節點| PICK[選定要戳的目標]
    PICK --> HYP[建立穩態假設<br/>能力四原則1]
    HYP --> INJ[注入真實故障<br/>原則2]
    INJ --> OBS[用可觀測性量測影響<br/>依賴能力三]
    OBS --> VERIFY{穩態指標守住了嗎?}
    VERIFY -->|否| WEAK[在地圖上標出脆弱點]
    VERIFY -->|是| OK[標為已驗證的韌性區]
    WEAK --> MAP
    OK --> MAP
```

> 白話：能力四不能單獨運作——它**靠能力三量測「戳下去後有沒有出事」**，又**靠能力一/二把結果畫回地圖**。這說明四大能力是一個閉環，不是四個孤島。

### 尚未解決的研究缺口（能力四）

- **從架構地圖自動推導「該注入哪種故障」**：目前選擇「戳哪裡、怎麼戳」高度仰賴人的經驗。若能從架構與依賴圖**自動找出最脆弱、最值得實驗的節點**（例如單點故障、無備援的關鍵路徑），會是真正的創新（研究缺口，推測待查）。
- **混沌實驗結果回饋到架構模型的閉環**：實驗發現的脆弱點，如何**自動轉成架構模型的修正建議**並標進地圖，目前缺乏成熟串接。
- **生產環境實驗的安全邊界**：「在生產環境跑實驗」原則強大但危險，如何自動界定「爆炸半徑」（blast radius，指故障影響範圍）以免真的弄垮系統，仍是工程與研究上的難點。

---

## 總結：巨人在哪、缺口在哪（一頁速覽）

### 各能力的「成熟度」與「最關鍵缺口」

| 核心能力 | 可站的主要巨人（成熟地基） | 成熟度（白話） | 最關鍵的研究缺口 |
|---|---|---|---|
| 一、視覺呈現與導覽 | 視覺資訊尋求箴言、焦點+脈絡綜述、語意縮放、漸進式揭露、樹狀圖、CodeCity（有實證）、力導向佈局、邊綑綁、ELK/Graphviz | 高：理論與函式庫都很成熟，多數可直接用 | 超大圖即時互動效能；語意縮放層級內容的自動推導 |
| 二、架構即真相來源 | C4 模型、Structurizr DSL、Mermaid/PlantUML/Graphviz（確定性產圖）| 中高：產圖工具成熟，但「圖與程式碼一致性」未解 | 設計圖↔真實程式碼的**即時自動漂移偵測**並畫回地圖 |
| 三、真實運行洞察 | 可觀測性三支柱、OpenTelemetry、分散式追蹤（Dapper）| 高：標準與工具鏈成熟 | 「實測呼叫圖」與「設計架構圖」的**自動疊合與落差標示** |
| 四、韌性主動驗證 | 混沌工程原則（正式定義+四原則）、Chaos Monkey/Simian Army | 中：原則與工具成熟，但與架構模型脫節 | 從架構圖**自動推導故障注入策略**並閉環回饋 |

### 最值得搶攻的「跨能力綜合缺口」（本工具的真正創新空間）

把四張表橫著看，會發現缺口高度集中在**同一個主題**：

```mermaid
flowchart TB
    GAP[核心綜合缺口<br/>三種真相的自動對齊與閉環]
    D1[設計期真相<br/>能力二 C4/架構即程式碼]
    D2[實作期真相<br/>能力二 靜態程式碼分析]
    D3[執行期真相<br/>能力三 追蹤/可觀測性]
    D4[韌性期真相<br/>能力四 混沌實驗結果]
    D1 --> GAP
    D2 --> GAP
    D3 --> GAP
    D4 --> GAP
    GAP --> OUT[畫在同一張語意縮放活地圖上<br/>自動標出彼此的落差與脆弱點]
    style GAP fill:#fdd
    style OUT fill:#cfc
```

白話總結：**單看每一塊，前人都已經造好很高的巨人，我們幾乎都能直接站上去**（視覺化、佈局、C4、OpenTelemetry、混沌工程原則）。真正沒人做好、值得我們投入的，是**把「設計該長怎樣／程式碼實際長怎樣／執行起來真的怎麼動／戳下去會不會倒」這四種真相，自動對齊、自動標出落差、並全部畫在同一張可語意縮放的活地圖上，形成一個會自我修正的閉環**。這個「四真相合一的閉環」就是本工具最該攻、也最稀缺的研究缺口。

---

## 來源清單（彙整）

**能力一 視覺呈現與導覽**
- [A review of overview+detail, zooming, and focus+context interfaces (ACM Computing Surveys, 2008)](https://dl.acm.org/doi/10.1145/1456650.1456652) ｜[全文 PDF](https://faculty.cc.gatech.edu/~stasko/7450/Papers/cockburn-surveys08.pdf)
- [Visual Information-Seeking Mantra (InfoVis-Wiki)](https://infovis-wiki.net/wiki/Visual_Information-Seeking_Mantra)
- [Progressive Disclosure (Nielsen Norman Group)](https://www.nngroup.com/articles/progressive-disclosure/)
- [Tree-Maps 原始論文 (Johnson & Shneiderman, 1991)](https://www.cs.umd.edu/~ben/papers/Johnson1991Tree.pdf) ｜[Treemap 歷史](https://www.cs.umd.edu/hcil/treemap-history/)
- [CodeCity (Wettel & Lanza)](https://www.semanticscholar.org/paper/CodeCity:-3D-visualization-of-large-scale-software-Wettel-Lanza/2592cfed78d4c610b9055f4c45d71d2cfa020749) ｜[對照實驗論文](https://www.semanticscholar.org/paper/Software-systems-as-cities:-a-controlled-experiment-Wettel-Lanza/006660d48903b216bf5f04cf47347f442c159265)
- [Force-Directed Edge Bundling (Holten & van Wijk, 2009)](https://onlinelibrary.wiley.com/doi/10.1111/j.1467-8659.2009.01450.x) ｜[d3.ForceBundle](https://github.com/upphiminn/d3.ForceBundle) ｜[Edge-Path Bundling (2021)](https://arxiv.org/pdf/2108.05467)
- [The Eclipse Layout Kernel (arXiv 2311.00533)](https://ar5iv.labs.arxiv.org/html/2311.00533) ｜[ELK Layered 演算法](https://deepwiki.com/eclipse-elk/elk/2.1-layered-layout-algorithm) ｜[elkjs](https://github.com/kieler/elkjs)

**能力二 架構即真相來源**
- [C4 model 官網](https://c4model.com/) ｜[C4 model (Wikipedia)](https://en.wikipedia.org/wiki/C4_model)
- [Structurizr 官網](https://structurizr.com/) ｜[Diagrams as code with C4 (Simon Brown)](https://dev.to/simonbrown/diagramming-distributed-architectures-with-the-c4-model-51cm)
- [Architecture Conformance 概覽 (ScienceDirect)](https://www.sciencedirect.com/topics/computer-science/architecture-conformance) ｜[Architecture view-based drift analysis](https://www.sciencedirect.com/science/article/pii/S0920548923000557)

**能力三 真實運行洞察**
- [Three Pillars of Observability (IBM)](https://www.ibm.com/think/insights/observability-pillars)
- [Observability primer (OpenTelemetry)](https://opentelemetry.io/docs/concepts/observability-primer/)

**能力四 韌性主動驗證**
- [Principles of Chaos Engineering](https://principlesofchaos.org/)
- [Chaos engineering (Wikipedia)](https://en.wikipedia.org/wiki/Chaos_engineering) ｜[Chaos Engineering (arXiv 1702.05843)](https://arxiv.org/pdf/1702.05843)

> 註：標「推測待查」者為本輪未能以單一權威來源完全確證之推論，後續可進一步查證；其餘論述均對應上方來源。
