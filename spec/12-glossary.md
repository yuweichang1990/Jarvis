# 12 · 詞彙表（Glossary）

## 白話導讀

這章是「白話 ↔ 術語」對照表，方便看 spec 時隨時對齊。延續產品自己的寫法：白話先講、術語在旁。

## 領域與產品詞彙

| 白話 | 術語／英文 | 意思 |
|---|---|---|
| 設計共探器 | Design Companion | 本產品；住在 Claude Code 裡、對談優先的設計夥伴。技能名 `jarvis`（2026-07-03 拍板，見 open-questions 決議 5）。2026-07-10 起另有獨立 app 形態（BYOK 直連 API，ADR-13），技能形態不廢 |
| 意圖半 | Intent half | 反問式釐清「要做什麼」的姿態（產品顧問、副駕） |
| 架構半 | Architecture half | 主動共同設計「系統長怎樣」的姿態（資深架構師夥伴） |
| 交棒樞紐 | Handoff pivot | 在 System Capability 處問「要不要開始畫系統」，點頭才從意圖半轉架構半 |
| 設計卷宗 | Design dossier | 隨對話長大的多檔產出（`intent.md`／`architecture.md`／`diagrams/`＋README） |
| 開場橋接圖 | Bridge diagram | Goal→Intent→Scenario→Capability 的第一張圖，把「想做什麼」一路橋接到「系統要能做到什麼」；P0 唯一保證產出 |
| 決定性選圖路由器 | Deterministic diagram router | 兩層中的「映射層」：拿 LLM 感知出的結構化訊號（phase／三軸成熟度／intentCategory）映射出剛好一張主圖；此映射跑在 LLM 之外（ADR-1、8.3） |
| 感知層 | Perception layer | 選圖兩層中的上層：LLM 每輪從對話讀出 phase／成熟度／intentCategory 等結構化訊號，餵給路由器 |
| 意圖類別 | IntentCategory | 「使用者此刻想談什麼」的固定清單列舉值；由感知層判讀，是路由器的輸入 |
| 圖目錄 | Diagram catalog | 全部 23 張圖的資料表（見 8.7）；路由器映射層讀它 |
| 階段引導 | StageGuide | 每階段的 goal／not-goal＋參考題庫＋結構鐵律＋保底；引導 LLM 生成提問（ADR-9） |
| 參考題庫 | Reference question bank | 範例問句，當啟發與 fail-closed 保底，非封閉菜單 |
| 目標導向引導生成 | Goal-conditioned generation | LLM 依 goal／not-goal 自行成題，不照稿、不亂飛 |
| not-goal | not-goal | 某階段現在「不要問／不要做」的事，當提問護欄 |
| 清洗通道 | Cleanup channel | 不可信文字餵 LLM 前的唯一受認可消毒入口（擋 prompt injection） |
| 提案再質詰 | propose-then-challenge | 架構半四步：PROPOSE→ASK→SURFACE→收斂 |
| 盤問閘門 | Challenge gate | 用 severity 決定是否盤問；一輪最多一條 |
| 兩層模型 | Two-layer model | 語意層（Mermaid 文字真相源）＋手繪覆蓋層 **〔已改版 2026-07-10，ADR-12：真相源改為場景 JSON，Mermaid 降級為 AI 草稿與匯出格式，手繪覆蓋層退役——人直接在畫布上編輯〕** |
| 幾何對位 | Geometry binding | 用 getBBox 確定手繪碰到哪個框／邊，不靠 LLM **〔已退役 2026-07-10，ADR-12：畫布改用 Excalidraw 後「畫的當下即綁定」，不再事後對位〕** |
| 帶錨點手勢 | Anchored gesture | 幾何對位後、交給 LLM 判讀的手勢清單 **〔已退役 2026-07-10，ADR-12：`anchored-gesture.schema.json` 一併退役〕** |
| format 反寫 | Reverse-write | 把手勢／口述翻成新 Mermaid 文字、重畫 **〔已退役 2026-07-10，ADR-12：人改過場景後不再回寫 Mermaid，反寫引擎（`rewrite.py`、`lib/mermaid_flow.py`）整條退役〕** |
| 三軸 | Three axes | 問題與對象／使用者流程／商業價值 |
| 三類卡片 | Cards | 意圖卡／流程卡／價值假設卡 |
| 種子 | Seed | brown-field 從程式碼預填的結構圖草稿，可被推翻 |
| 精準點名 | Reference naming | brown-field 選配入口：把對話提到的東西對應到現成程式碼裡的具體模組／符號名（P4，尚未實作） |
| 會談狀態 | session.json | 卷宗 `.design/` 下的機器狀態檔，跨輪保存 phase／成熟度／intentCategory，供下一輪還原 |
| 誠實近似 | Honest approximation | 無原生型別的圖用 flowchart/mindmap/表格近似，並安靜註記 **〔判準已改 2026-07-10，ADR-12 修訂 ADR-3：近似＝不在 mermaid-to-excalidraw 可轉五種之列，AI 起草時走 skeleton 直出並必附 `approxNote`〕** |
| fail-closed | fail-closed | 缺資料標待釐清、LLM 失敗退回參考題庫，不偽裝正常 |

## 2026-07-10 轉向新增詞彙（ADR-12／13／14）

| 白話 | 術語／英文 | 意思 |
|---|---|---|
| 場景 JSON | Scene JSON（Excalidraw scene；卷宗 `diagrams/*.scene.json`） | 畫布自己的存檔格式，2026-07-10 起是每張圖的編輯正本（真相源），一張圖一檔（ADR-12） |
| 語意鍵 upsert | Semantic-key upsert | AI 跨輪更新既有圖的方式：元素帶語意鍵（catalogId＋節點名），同鍵就地改內容、不動位置與尺寸，使用者搬過的框保得住（ADR-12） |
| SceneBridge | SceneBridge（場景協作層） | 宿主與 Excalidraw 之間唯一的接觸面模組（`packages/app/src/scene-bridge/`）：全 repo 只有它能 import Excalidraw，方便日後換牌（ADR-14） |
| BYOK | Bring Your Own Key（自帶金鑰） | 使用者填自己的 Anthropic API 金鑰，app 直連官方 API、不經任何我方伺服器，金鑰與資料留在使用者手上（ADR-13） |

## 標準圖／方法詞彙

| 白話 | 術語 | 備註 |
|---|---|---|
| 系統脈絡圖 | C4 Context (C1) | 近似（flowchart） |
| 容器圖 | C4 Container (C2) | 近似（flowchart），種子強 |
| 元件圖 | Component Diagram | native（flowchart／classDiagram），種子強；對應 catalog `component` |
| C4 元件圖 | C4 Component (C3) | 近似（flowchart），種子強；對應 catalog `c4-component` |
| 程式碼層 | C4 Code (C4) | classDiagram；green-field 多半略過 |
| 循序圖／時序圖 | Sequence Diagram | Mermaid 原生型別，畫得準 |
| 實體關係圖 | ER Diagram | Mermaid 原生型別，畫得準 |
| 狀態機圖 | State Machine | Mermaid 原生型別（stateDiagram-v2），畫得準 |
| 使用者旅程圖 | User Journey Map | 近似（journey 不在 mermaid-to-excalidraw 可轉五型內，改走 skeleton 直出；原生型別本身也僅單一情緒軸） |
| 使用者流程圖 | User Flow | flowchart 呈現 |
| 影響地圖 | Impact Mapping | 近似（無原生型別） |
| 使用案例圖 | Use Case Diagram | 近似 |
| 使用者故事地圖 | User Story Map | 近似（表格／flowchart） |
| 價值流圖 | Value Stream Map | 近似 |
| 業務能力地圖 | Business Capability Map | 近似（mindmap） |
| 架構決策紀錄 | ADR | 見第 9 章 |
| arc42 | arc42 | 本 spec 採用的 12 章架構文件模板 |

> **2026-07-10 註記（ADR-12 修訂 ADR-3，T-19 已收尾）**：判準已從舊的「Mermaid 原生 6 種」改為「mermaid-to-excalidraw 可原生轉入畫布的五種圖型」（flowchart、sequence、class、state、ER）。使用旅程圖（journey）不在五種之列，依新判準重標為近似，上表該列已同步；逐張重算已於 2026-07-10（T-19）完成，以 `catalog.json` 為準。
