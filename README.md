# Jarvis — 設計共探器（Design Companion）

> 這份文件是整個專案的入口地圖。第一次來的人讀完這一頁，就知道「這是什麼、權威文件在哪、現在進行到哪、下一步是什麼」。

## 一、白話導讀：這是什麼

**設計共探器**（技能名 `jarvis`）是一個寄住在 AI 助理裡的技能（agent skill，指掛在像 Claude Code 這類 AI 助理上的外掛能力）。它要解決的痛很單純：很多人面對「我想做一個東西」時，**先想不清楚要做什麼**，就算想清楚了也**不知道系統該長怎樣**。

它的做法是讓你**只用白話聊天**，同一個夥伴會有兩種姿態：

1. **意圖半**：像副駕一樣反問你，陪你把「替誰解決什麼痛、使用者怎麼走、價值在哪」想清楚；
2. **架構半**：像資深架構師，主動提方案、用白話問取捨，陪你把系統設計出來。

全程的產出是一份**會長大的設計卷宗**：`intent.md`、`architecture.md`、`diagrams/*.mmd`（業界標準圖，用 Mermaid 畫）——純文字檔、天然可版控。該畫哪張圖由系統自動挑（決定性選圖，指最後由不靠 AI 的程式查表定案），永遠不會把一整份圖菜單丟給你選。

## 二、權威文件在哪

**`spec/` 是本專案的單一權威來源**：一套 arc42 格式（業界標準的架構文件模板，共 12 章）的完整規格，精確到可以直接照著動工。從 `spec/README.md` 進入，那裡有全部章節的索引與導讀。

規格的未決問題（`spec/open-questions.md` 共 8 項）已於 **2026-07-03 全數拍板**：預設值全收，技能名定為 `jarvis`。

## 三、目錄導覽

| 路徑 | 是什麼 |
|---|---|
| `spec/` | **單一權威**：arc42 架構規格書（12 章＋已拍板的 open-questions） |
| `src/jarvis/` | **產品本體**：技能套件（SKILL.md 主迴圈＋決定性腳本＋資料＋檢視器） |
| `tests/` | 全部測試：單元／整合／樣本對話腳本／Playwright E2E |
| `scripts/install-skill.ps1`（`.sh`） | 把 `src/jarvis/` 佈署到 `.claude/skills/jarvis/`（佈署品不入庫） |
| `docs/PLAN.md` | 開發計畫：20 個元件的規格卡與派工紀錄 |
| `docs/decisions/` | 產品與流程類的決策紀錄（架構類決策記在 `spec/09`，見該資料夾 README 的分工說明） |
| `.claude/agents/` | 專案 subagent：`dossier-checker`（卷宗稽核）、`seed-extractor`（種子抽取） |
| `.claude/skills/livemap/` | 前身「活地圖」技能，保留作為 P4 種子抽取的前身參考 |
| `CLAUDE.md` | 給 AI 助理的專案工作守則 |

## 四、目前狀態與怎麼用

- **狀態**：`docs/PLAN.md` 的 20 個元件（P0–P5）已於 **2026-07-04 全數交付並通過驗收**——白紙對談產圖（P0）、意圖半六圖與卡片（P1）、架構半共同設計與閘門質詰（P2）、手繪／口述改圖（P2.5）、清洗通道與維運圖（P3）、brown-field 種子（P4）、MCP 化（P5）。527 個測試＋4 條瀏覽器 E2E 全綠。
- **怎麼用**：跑 `scripts/install-skill.ps1`（或 `--global` 裝到所有工作區），然後在 Claude Code 對它說一句「我想做一個⋯⋯」就開始；想在圖上手繪，跑 `python .claude/skills/jarvis/scripts/viewer_server.py --dossier <卷宗>`。
- **技術棧**：shell＋agent skill＋HTML/JS＋Python，除非其他語言有明顯優勢（見 `spec/02-constraints.md`）。

## 五、歷史沿革（一句話版）

本專案經過兩輪多人隔離發想研究（round-1「投影台 Jarvis」、round-2 乾淨重跑驗證）與一個已建成的活地圖原型（livemap v0），於 2026-06-28 收斂轉向為現在的「對談優先設計共探器」。兩輪研究底稿已從工作目錄移除，完整內容保留在 git 歷史（baseline commit `19741b6`）。
