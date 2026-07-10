# 5 · 建構區塊視圖（Building Block View）

## 白話導讀

這章把系統「打開蓋子」，看裡面有哪些零件、誰連誰。下面第一張是 **C4 第二層：容器圖（C2）**，把系統拆成幾個職責清楚的內部容器；再往下是關鍵容器的元件（C3）說明。

## 5.1 Level 1 — 容器圖（C2）

```mermaid
flowchart TB
  user["使用者"]

  subgraph dc["設計共探器"]
    clean["清洗通道<br/>Cleanup Channel<br/>(擋 prompt injection)"]
    conv["對談引擎<br/>Conversation Engine<br/>意圖半 / 架構半"]
    router["決定性選圖路由器<br/>Diagram Router<br/>(映射層: 結構化訊號→圖, LLM 之外)"]
    tmpl["StageGuide／參考題庫<br/>反問引導 goal/not-goal<br/>+ 質詰劇本 (版本化)"]
    cat["圖目錄<br/>Diagram Catalog (資料)"]
    writer["卷宗寫入器<br/>Dossier Writer + README 索引"]
    render["渲染／語法檢查<br/>Mermaid Render + Lint"]
    inter["圖互動層<br/>Interaction Layer (P2.5)"]
    seed["brown-field 種子抽取器<br/>(P4)"]
  end

  fs["檔案系統 / 卷宗"]

  user -->|不可信文字| clean
  clean -->|乾淨文字| conv
  conv -->|查詢: 階段,三軸,意圖類別| router
  router -->|讀規則| cat
  router -->|剛好一張主圖＋≤2替代| conv
  conv -->|依 goal/not-goal 引導生成| tmpl
  conv -->|寫結論| writer
  writer --> render
  writer --> fs
  inter -->|format 反寫新 .mmd| writer
  seed -.->|預填種子,可被推翻| conv
```

> 註：本圖以 `flowchart` 近似呈現 C4 Container（C2）。
>
> 哪些容器以 **subagent** 落地（種子抽取／質詰面板／一致性檢查），見 5.4 與 ADR-8。
>
> 註（2026-07-10）：圖中「圖互動層」已被 ADR-14 取代（2026-07-10）：畫布改嵌 Excalidraw，接觸面收口在 `packages/app/src/scene-bridge/`。原圖保留供追溯。

## 5.2 容器職責表

| 容器 | 職責 | 不負責 | 階段 |
|---|---|---|---|
| **清洗通道** | 所有使用者貼入／手寫／口述文字的唯一受認可入口，擋 prompt injection | 語意理解 | P0 雛形、P3 接齊 |
| **對談引擎** | 意圖半反問迴圈＋架構半 propose-then-challenge；依 StageGuide 引導生成提問；維護會談狀態 | 自己挑圖（那是路由器的事）；放任問出踩 not-goal、違反結構鐵律的問題 | P0→P2 |
| **決定性路由器（映射層）** | 拿 LLM 感知出的結構化訊號 `(phase, 三軸成熟度, intentCategory)` 映射出**剛好一張**主圖＋≤2 替代 | 讀自由文字、用 LLM 做最後映射 | P0 雛形 |
| **StageGuide／參考題庫** | 版本化的階段 goal／not-goal、參考問句（啟發＋保底）、質詰劇本 | 當封閉菜單鎖死 LLM | P0→P2 |
| **圖目錄** | 23 張圖的資料（id／半／階段／呈現法／忠實度／種子強度／優先級；清單見 8.7） | 流程控制 | P0→ |
| **卷宗寫入器** | 寫 `intent.md`／`architecture.md`／`diagrams/*.mmd`＋自動 README 索引 | 渲染 | P0→ |
| **渲染／語法檢查** | `.mmd` 過 Mermaid 解析、確保語法無誤 | 自由排版 | P0→ |
| **圖互動層**（已被 ADR-14 取代，2026-07-10，見表下註） | 自製檢視器＋手繪覆蓋層＋getBBox 定位＋format 反寫 | 像素級自由排版 | P2.5 |
| **種子抽取** | 從現成 repo 抽 import／符號邊，預填架構結構圖種子 | 擋住 green-field | P4 |

> 註（2026-07-10）：「圖互動層」一列已被 ADR-14 取代（2026-07-10）：畫布改嵌 Excalidraw，接觸面收口在 `packages/app/src/scene-bridge/`；自製檢視器整套退役。原列保留供追溯。
>
> 註（2026-07-10）：卷宗寫入器 v2 起寫 `diagrams/*.scene.json`＋匯出物（`.mmd` 降為草稿留檔，見 spec/08 §8.9.1）；Mermaid 解析僅適用於草稿與匯出物（spec/10 驗收 6）。

## 5.3 Level 2 — 對談引擎的元件（C3，文字描述）

對談引擎內部分兩半，共用一份會談狀態（資料模型見第 8 章）：

- **意圖半（IntentEngine）**
  - `EchoSummarizer`：把使用者剛說的覆述一遍。
  - `QuestionComposer`：依 StageGuide 的 goal／not-goal，再看三軸成熟度，**引導生成單一**下一問（題庫只當參考與保底，並守住 not-goal 和結構鐵律）。
  - `ContradictionSpotter`：溫和點名矛盾與缺口。
  - `CardSink`：沉澱意圖／流程／價值假設三類卡片，未問清標「待釐清」。
- **架構半（ArchitectureEngine）**
  - `Proposer`：提 2-3 風格，白話講效果（模式名只進卷宗括號）。
  - `TradeoffAsker`：用「會發生什麼後果」問取捨。
  - `ChallengeGate`：依 `severity` 閘門，一輪最多一條白話質詰；高風險才升級。
  - `Converger`：收斂；未回應質詰只記內部欄位，不當徽章。
- **共用：交棒樞紐（HandoffPivot）** — 在 System Capability 處問「要不要開始把系統畫出來？」，使用者點頭才從意圖半轉架構半。

> C3 元件圖（`flowchart`／`classDiagram`）在實作 P2 時補上；此處先以文字定義契約。

## 5.4 落地形態：skill / subagent / 決定性程式（見 ADR-8）

同樣是「容器」，落地形態不同。原則：**對談心臟用主迴圈 skill；自主旁支用 subagent；高頻可窮舉的決策用 LLM 之外的程式。**

| 容器 | 落地形態 | 為什麼 |
|---|---|---|
| 對談引擎（意圖半／架構半／交棒樞紐） | **主迴圈 skill** | human-in-the-loop 多輪對談，使用者需逐句在迴圈裡 |
| 決定性路由器 | **LLM 之外的程式** | 高頻、可窮舉、需穩定（ADR-1），不是 subagent |
| StageGuide／圖目錄 | **資料** | 被 skill 讀取，本身不執行 |
| 卷宗寫入器／渲染／語法檢查 | **主迴圈工具** | 機械性，無需獨立判斷 |
| 清洗通道 | **主迴圈工具** | 所有 LLM 通道（含 subagent）都須穿過 |
| brown-field 種子抽取（P4） | **subagent** | 自主掃 repo、很佔脈絡、回報精煉種子；最佳候選 |
| 對抗式質詰面板（P2/P3，選配） | **subagent（多視角並行）** | 各持視角（安全／成本／可靠性）獨立挑提案；**須守盤問閘門、輸出節流**（ADR-5） |
| 卷宗一致性／完整性檢查 | **subagent（週期性）** | 自主查漏：近似圖漏註記、待釐清未寫入、圖與結論對不上 |

> subagent 講的是「把一件工作派出去、各自隔離地跑完再回報」；MCP（ADR-7）講的是「把整個技能封裝起來對外供應」——兩者是不同維度，可並存：MCP 化後內部照樣可派 subagent。

### 5.4.1 app 形態的落地對照（2026-07-10 依 ADR-13 增補）

2026-07-10 拍板 ADR-13 之後，系統多了第二個形態——獨立平板 app（不住在 Claude Code 裡，部署見 spec/07 §7.5）。上表的技能形態照舊不動；「心臟／旁支／真實腳本」的分工原則在 app 形態不變，只是每個位置換成等價零件：

| 原則位置 | 技能形態（照舊） | app 形態（ADR-13） |
|---|---|---|
| 對談心臟 | 主迴圈 skill | **自寫的薄對話迴圈引擎（DialogueLoopEngine，TypeScript）**——固定五步、純函式加狀態轉移器，直接架在官方 `@anthropic-ai/sdk` 上，不採用 agent framework（ADR-13 決定 5） |
| 自主旁支（質詰面板、一致性檢查等） | subagent | **等價的背景 API 呼叫**，並繼承 ADR-8 的全部約束——輸出先收斂成一條再過挑戰閘門節流（不得繞過閘門變連珠炮）、拿到的不可信文字仍先走清洗通道（不變式 9）。兩個子代理提示檔移入 `assets/prompts/` 兩形態同源共用；種子抽取的背景呼叫在 app v1 沒有執行點（brown-field 掃描留在技能形態） |
| 高頻可窮舉的決策（選圖路由、成熟度門檻、對位判斷等） | LLM 之外的真實腳本 | **照舊是 LLM 之外的真實腳本**（TypeScript 純函式；既有 pytest 的輸入輸出對就是 TS 版的規格，測資平移成等價測試才算移植完成） |

**monorepo 佈局**：為了讓兩形態共用同一套規則資料，repo 改為 monorepo（一個 repo 裝多個套件）——`packages/core`（TypeScript 方法論核心，純邏輯）、`packages/app`（React 加 Excalidraw 的 web app，依賴 core）、`packages/shell`（Capacitor 原生殼）三套件；既有 `src/jarvis/`（Python 技能形態）續用並改讀兩形態共用的 `assets/` 資料目錄。目錄樹與依賴方向紀律的正典見 [docs/devplan-app-v1/02-components.md](../docs/devplan-app-v1/02-components.md) §6，本章不重複維護。
