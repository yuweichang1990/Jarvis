# assets/prompts/ 與 .claude/agents/ 的關係

這裡放的兩份子代理提示（`seed-extractor.md`、`dossier-checker.md`）是**兩形態共用的來源版本**：技能形態（Python，`src/jarvis/`）與 app 形態（TypeScript，`packages/`）要用到同一套子代理提示內容時，都從這裡讀。

`.claude/agents/` 底下的同名兩份檔案**保留不刪**，因為那是本 repo 目前用 Claude Code 開發時，Claude Code 執行環境實際載入子代理定義的地方（frontmatter 含 `tools`、`model` 等 Claude Code 專用欄位，`assets/prompts/` 版本不含這些欄位，只留提示正文）。

兩處目前是**手動同步**：改動提示內容時，`assets/prompts/` 與 `.claude/agents/` 兩邊都要跟著改，避免兩形態或「開發時的 Claude Code」與「產品本身」讀到不同版本的提示。未來若要自動化同步（例如其中一份改用 symlink 或 build script 產生另一份），另立決策記錄。

## 內容清單

| 檔案 | 用途 |
|---|---|
| `seed-extractor.md` | brown-field 種子抽取子代理提示（自主掃現成 repo 的模組依賴，回報「標明推測」的依賴圖草稿） |
| `dossier-checker.md` | 卷宗一致性檢查子代理提示（掃設計卷宗，回報近似圖缺註記、檔案清單對不上等確定性違規） |

## 已知待辦（不在本次搬遷範圍內）

`dossier-checker.md` 提示內文目前仍引用 `.mmd` 作為圖的欄位；依 [04-data §4](../../docs/devplan-app-v1/04-data.md) 的同步規則，日後圖欄位改形（`sceneFile`、`exports`、`mermaidDraft`）時，提示內容需要同步更新——這項內容改版屬於卷宗欄位改版工作，不在「純搬遷」範圍，故本次未動提示正文。
