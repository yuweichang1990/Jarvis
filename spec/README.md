# 設計共探器 — 架構規格書（arc42）

## 白話導讀

這個資料夾是「**要做出什麼、精確到能直接照著寫**」的規格，採用業界標準的 **arc42** 架構文件模板（12 章），是本專案的**單一權威來源**——先前的 `design-companion/` 舊計畫已整併進這份 spec，不再單獨保留。

涵蓋：產品脈絡、建構區塊、執行期、資料模型、架構決策（ADR）、品質需求與驗收。拿著它就能動工。

> 有趣的地方：這份 spec **用這產品自己要會畫的標準圖來描述它自己**——C4 脈絡圖（C1）、容器圖（C2）、循序圖、使用者流程圖、資料 UML（class／ER）。等於先把這產品該畫出來的東西，親自示範一遍。

## arc42 章節索引

| 檔案 | arc42 章 | 講什麼 | 內含的圖 |
|---|---|---|---|
| `01-introduction-goals.md` | 1 引言與目標 | 要解決什麼、品質目標、關係人 | — |
| `02-constraints.md` | 2 約束條件 | 技術與組織約束（跑在 Claude Code 裡等） | — |
| `03-context-scope.md` | 3 系統脈絡與範圍 | 系統邊界、外部角色與系統 | **C1 系統脈絡圖** |
| `04-solution-strategy.md` | 4 解決策略 | 核心做法的一頁總綱 | — |
| `05-building-block-view.md` | 5 建構區塊視圖 | 內部容器／模組分解 | **C2 容器圖**、C3 元件 |
| `06-runtime-view.md` | 6 執行期視圖 | 跑起來時誰呼叫誰 | **使用者流程圖**＋3 張**循序圖** |
| `07-deployment-view.md` | 7 部署視圖 | Skill→MCP 的落地形態 | 部署近似圖 |
| `08-crosscutting-concepts.md` | 8 跨切面概念 | 資料模型、圖目錄、護欄、清洗、StageGuide | **資料 UML（class＋ER）** |
| `09-architecture-decisions.md` | 9 架構決策 | ADR：路由器在 LLM 外、兩層模型等 | — |
| `10-quality-requirements.md` | 10 品質需求 | 可證偽不變式＋品質情境＋驗收 | — |
| `11-risks-technical-debt.md` | 11 風險與技術債 | 已知風險與延後項 | — |
| `12-glossary.md` | 12 詞彙表 | 名詞對照（白話↔術語） | — |
| `open-questions.md` | （附錄） | 已拍板決議（2026-07-03 全數拍板） | — |

## 權威檔案對照表（spec 章節 ↔ 資料／程式的 truth 在哪）

| spec 章節 | 出廠品（衝突時互相對照，發現漂移要回寫） |
|---|---|
| 8.1 資料模型 | `src/jarvis/schemas/*.schema.json`（機器驗證的契約本體） |
| 8.3 路由規則 | `src/jarvis/data/router-rules.json` |
| 8.4 StageGuide | `src/jarvis/stage-guides/**/v*.json`（版本化） |
| 8.7 圖目錄 | `src/jarvis/data/catalog.json` |
| 第 9 章 ADR | 架構類決策記這裡；產品／流程類記 `docs/decisions/` |

## 目前狀態

- **階段**：arc42 規格**已定稿並通過審查**；`open-questions.md` 8 項已於 2026-07-03 全數拍板（預設全收，技能名定為 `jarvis`）。**P0–P5 已於 2026-07-04 全數實作完成並通過各階段退出條件**（10.4；驗收 1–9 全過）——程式碼在 `src/jarvis/`，元件分解、派工與完成紀錄見 `docs/PLAN.md`。
- **下一步**：進入使用與迭代期——拿真實對話回饋 StageGuide（R-5 的迭代路徑），已知留待事項見 `docs/PLAN.md` 進度節。

## 鎖定的地基決策（已拍板、非待議；ADR 詳見第 9 章）

1. **白紙優先**：green-field 全程零程式碼可走完；brown-field 是選配、最後接（P4）。
2. **不自製泛用活地圖**：改用標準圖（C4／時序／ER／狀態機／Use Case／Journey…），多為 Mermaid。
3. **同一夥伴、兩種姿態**：意圖半像一位會反問的副駕，架構半像一位會主動提案的架構師；這個切換要讓人自然感覺到，而不是大聲宣布。
4. **選圖採兩層**：LLM 讀出結構化訊號、決定性路由器做映射；一次只挑一張主圖，永不把整份圖菜單（23 張）丟給使用者。
5. **圖互動採「兩層模型」（選項 1）**：以 Mermaid 文字為真相源，外加一層手繪覆蓋層；**否決** draw.io 式像素級自由排版（選項 3）。
