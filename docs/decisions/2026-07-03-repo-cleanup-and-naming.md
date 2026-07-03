# 2026-07-03：repo 清理、技術棧、open-questions 全收、技能命名、產品定位

## 背景

`spec/`（arc42 規格）於 2026-06-28 成為單一權威後，repo 裡仍留著三處名實不符：根 README 還在講已被取代的 round-1「投影台 Jarvis」方案、CLAUDE.md 寫著與 spec 不符的 dotnet 10 技術棧、決策紀錄規範是空檔。另外 `spec/open-questions.md` 有 8 項待拍板（皆已填預設值）。產品擁有者在完整讀完理解總結後，一次拍板了下列五件事。

## 決定

1. **歷史檔案刪除**：round-1（`00-due-diligence/`、`01-ideation/`、`02-review/`、`03-final/`）、`round-2/`、`RUN-ROUND-2.md`、`docs/post-v0-plan/` 全數從工作目錄刪除；先建 git baseline commit（`19741b6`）保留完整歷史。根 README 改寫成入口導讀，指明 `spec/` 是現行唯一權威。
2. **技術棧**：shell＋agent skill＋HTML/JS＋Python，除非其他程式語言有明顯優勢；CLAUDE.md 原本的「dotnet 10 預設 runtime」不再適用。
3. **spec/open-questions.md 八項全收預設值**（卷宗放各專案工作區、檢視器分工、P0 範圍、路由器簡單規則表、四種手勢、質詰面板先不做、提問不分級）。
4. **命名**：技能名定為 **`jarvis`**（沿用專案名與電影管家的願景意象）；產品中文名續稱「設計共探器」（Design Companion）。
5. **產品定位**：自用工具＋開源分享＋展示想法與開發能力（三者並存）。

## 理由

- 專案 CLAUDE.md 的一致性原則要求 canonical 命名與文件同步，不長期保留雙軌；歷史底稿的價值已沉澱進 spec，留在工作目錄只會誤導新讀者（包括每次冷啟動的 AI 助理）。刪除前先進 git，可回復、不心疼。
- 技術棧跟著產品形態走：產品是 agent skill＋純文字卷宗＋本機檢視器，dotnet 是舊模板殘留。
- open-questions 的預設值經產品擁有者審閱後認為站得住，全收讓 spec 正式定稿、可以開工。
- 命名捨棄 spec 原建議的「另起新名（如 design-companion）」，選擇 `jarvis`：短好記、與專案倉庫同名、承接願景意象；「看不出功能」的缺點由產品中文名「設計共探器」補足。
