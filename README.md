# Jarvis — 設計共探器（Design Companion）

> 用聊天把「我想做一個東西」變成一份看得懂、可開工的系統設計。
>
> **English**: Jarvis is an agent skill that turns plain-language conversation into standard software-design diagrams (Mermaid) and a growing "design dossier". Chat about what you want to build; it asks the right questions, picks the right diagram deterministically, and writes everything to version-controllable text files. Docs are in Traditional Chinese; the code and specs are readable without it.

![開場橋接圖範例](examples/expense-app/diagrams/00-bridge.png)

*↑ 一場對話聊幾句後自動產出的「開場橋接圖」——把目標、意圖、情境、系統要能做到什麼接成一條線。完整範例卷宗在 [`examples/expense-app/`](examples/expense-app/)。*

## 一、這是什麼

**設計共探器**（技能名 `jarvis`）是一個掛在 AI 助理上的外掛能力（agent skill；目前的宿主是 [Claude Code](https://claude.com/claude-code)——Anthropic 的 AI 終端助理，就是你平常跟它聊天寫程式的那個工具）。它解決的痛很單純：很多人面對「我想做一個東西」時，**先想不清楚要做什麼**，就算想清楚了也**不知道系統該長怎樣**。

用法是**只用白話聊天**。同一個夥伴有兩種姿態：

1. **意圖半**（先想清楚「要做什麼」）：像副駕一樣反問你——替誰解決什麼痛、使用者怎麼走一遍、為什麼值得做。
2. **架構半**（再一起設計「系統長怎樣」）：像資深架構師——主動提兩三種做法、用白話問取捨、高風險處幫你壓力測試。

全程的產出是一份**會長大的設計卷宗**（一個資料夾：`intent.md` 記「要做什麼」、`architecture.md` 記「系統長怎樣與為什麼」、`diagrams/` 放業界標準圖）——純文字檔、天然可版控。該畫哪張圖由一段不靠 AI 的程式查表決定（決定性選圖），永遠不會丟一份圖菜單要你選。

**它不寫程式。** 它的終點是一份可以直接交給任何工程師或 AI coding agent 開工的設計（見 [`docs/decisions/`](docs/decisions/) 的定位原則）。

## 二、第一次用（五步）

1. **前置需求**：
   - [Claude Code](https://claude.com/claude-code)（jarvis 住在它裡面）
   - Python 3.11+，然後 `pip install -r requirements.txt`（只有一個相依）
   - Node 18+ 並在本 repo 跑 `npm install`（圖的語法檢查與 PNG 匯出用）
2. **安裝技能**（在本 repo 根目錄）：
   ```powershell
   .\scripts\install-skill.ps1          # Windows；只在本 repo 生效
   .\scripts\install-skill.ps1 -Global  # 裝到所有專案
   ```
   （macOS／Linux 用 `./scripts/install-skill.sh`，全域參數是 `--global`。）
3. **開始聊**：打開 Claude Code，說一句——「**我想做一個⋯⋯**」（例：讓鄰居互借工具的 app）。它會覆述、每輪只問一個問題，聊幾句就自動畫出第一張圖。
4. **看產出**：卷宗長在你的工作資料夾——`intent.md`（給人看的結論）、`diagrams/*.mmd`（圖的文字源，Claude Code 可直接預覽）、`README.md`（自動索引）。想帶走圖：站在本 repo 根目錄跑 `npm run export -- <圖路徑>` 匯出 PNG／SVG。
5. **想動手畫**（選配）：安裝腳本收尾會印出「一行啟動檢視器」的指令（帶著你機器上的實際安裝路徑），照抄執行即可，長這樣：
   ```
   python "<安裝目錄>/scripts/viewer_server.py" --dossier <卷宗資料夾>
   ```
   （`<安裝目錄>` 視安裝方式而定：本 repo 內安裝是 `.claude/skills/jarvis`，加 `-Global`／`--global` 時是 `~/.claude/skills/jarvis`。）瀏覽器會自動開啟——在圖上畫線、圈選、打字、換主題色，按「整理」變回乾淨標準圖（Ctrl+Z 復原、Ctrl+Y 重做；右上「？ 手勢說明」有手勢速查表）。

## 三、目錄導覽

| 路徑 | 是什麼 |
|---|---|
| `examples/expense-app/` | **先看這個**：一份完整的範例卷宗（含渲染好的 PNG） |
| `spec/` | **單一權威**：arc42 架構規格書（12 章；含「spec 章節 ↔ 權威檔案」對照表） |
| `src/jarvis/` | 產品本體：技能主迴圈（SKILL.md）＋決定性腳本＋資料＋檢視器 |
| `tests/` | 測試：單元／整合／樣本對話腳本／Playwright E2E（雙路徑） |
| `docs/PLAN.md` | 開發計畫：20 個元件的規格卡與完成紀錄 |
| `docs/decisions/` | 產品與流程決策紀錄（架構類記在 `spec/09` 的 ADR） |
| `.claude/agents/` | 專案 subagent：卷宗稽核員、種子抽取員 |
| `CONTRIBUTING.md`／`LICENSE` | 怎麼貢獻（MIT 授權） |

## 四、目前狀態

規格（arc42）與實作（P0–P5：白紙對談產圖 → 意圖圖組 → 架構共同設計 → 手繪／口述改圖 → 清洗與維運圖 → brown-field 種子 → MCP）已全數交付並通過各階段驗收；經兩輪多角色易用性測試迭代。快測試套件由 CI 守護（見 `.github/workflows/`）；mmdc 真渲染慢測試與雙路徑瀏覽器 E2E 較重，在本機手動跑（指令見 `CONTRIBUTING.md`）。技術棧：shell＋agent skill＋HTML/JS＋Python（見 `spec/02`）。

## 五、歷史沿革（一句話版）

本專案經過兩輪多人隔離發想研究（round-1「投影台 Jarvis」、round-2 乾淨重跑驗證）與一個已建成的活地圖原型（livemap v0），於 2026-06-28 收斂轉向為現在的「對談優先設計共探器」；研究底稿保留在 git 歷史（baseline commit `19741b6`）。
