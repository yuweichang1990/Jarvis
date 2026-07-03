# 活地圖 livemap（v0）

> 指一個資料夾、說一句話，工具就把你**真實程式庫**畫成一張**系統設計觀點的分層架構圖**：
> 入口（前門）在最上層、依角色由外而內分層、連線有方向，還能挑一條請求流看一次請求怎麼跑。
> 唯讀、跑在本機、不連雲端。

這是 Jarvis 研究收斂後的第一個能動初版（v0）。它把「召喚、關係視覺化、發現意圖」做成
操作極簡的工具；容錯／高可用／監控那類進階能力刻意延後。

## 它怎麼畫這張圖（兩階段：結構 × 語意）

1. **結構掃描（tree-sitter，便宜又準）**：抓骨架——套件、import、**入口偵測**（`__main__`
   守衛、pyproject scripts、FastAPI/Click/MCP 等框架）、docstring。產出 `map.json` 與精簡的
   `structural-digest.json`。
2. **語意理解（Claude，懂語意）**：讀那份摘要＋挑關鍵檔細讀，推斷每個模組「實際在做什麼」、
   精選有意義的交互、整理出幾條請求流，產出 `architecture.json`。
   這一步把圖從「泛用依賴圖」升級成「系統設計圖」。

檢視器**優先讀 `architecture.json`**（語意版）；沒有就退回用結構摘要畫（仍有分層與入口）。

## 三步上手

```bash
# 0) 先決條件（只需一次）
python -m pip install tree-sitter tree-sitter-python tree-sitter-typescript tree-sitter-javascript

# 1) 結構掃描一個專案
python derive_map.py "C:/path/to/your/project"

# 2)（可選但推薦）語意分析：用 /livemap 技能讓 Claude 讀 structural-digest.json + 關鍵檔，
#    產生 viewer/data/architecture.json（見 SKILL.md）。沒有也能跑，只是少了白話職責與請求流。

# 3) 開地圖
python serve.py --no-derive
#   或一步到位（只做結構）：python serve.py "C:/path/to/your/project"
```

開好後在瀏覽器看 **http://127.0.0.1:8765/**。

## 怎麼讀這張圖（操作面）

- **分層**：由上而下＝由外而內——入口/前門 → 閘道/介面 → 服務/邏輯 → 狀態/資料 → 基礎設施。
- **入口**：黃色、方角、帶 ▸/🌐/⌨/🔌 圖示的就是前門（請求/執行從這裡進）。
- **方向**：連線有箭頭，A→B＝A 用 B。
- **召喚**：上方搜尋框打一塊你想看的（`gateway`、`state`、`agent`），地圖把它拉到中央、亮起關係。
- **請求流**：右上「看一條流程」挑一條，地圖高亮整條呼叫鏈（例如 cli→run_agent→agent→…→state）。
- **看細節**：點任一模組，右側列出它的白話職責、依賴誰、被誰依賴、主要檔案。
- **追蹤下游**：點入口（或面板按「▶ 追蹤下游流程」）高亮它一路觸及的所有模組。
- **C4 鑽入**：面板按「🔍 鑽入內部」進到該套件的檔案層元件圖——依語意角色分群、**點任一連線會顯示這個關係的白話說明**（例如「對話迴圈把工具交給 tool_executor 執行再收回結果」）。有 `components/<套件>.json` 就顯示語意版，沒有就用結構版（關係說明＝「匯入了哪些東西」）。
- **發現意圖**：右上「📌 意圖」（白紙時搭配技能問答用）。

## 搭配 Claude Code（/livemap 技能）

這個資料夾本身就是一個 Claude Code 技能。在 Claude Code 輸入 `/livemap <專案路徑>`，Claude 會
自動做結構掃描＋語意分析＋開地圖；之後你說「把登入那塊叫出來」，它會找出對應模組讓地圖 live 聚焦。
詳見 `SKILL.md`。要在任何專案都能用，把整個 `livemap` 資料夾複製到 `~/.claude/skills/livemap/`。

## 檔案

| 檔案 | 作用 |
|---|---|
| `derive_map.py` | 階段一：tree-sitter 結構掃描＋入口偵測 → map.json / search-index.json / structural-digest.json |
| `serve.py` | 一鍵：掃描 → 開本機伺服器 → 開瀏覽器 |
| `summon.py` | 把召喚目標寫進 focus.json，地圖即時聚焦 |
| `viewer/` | 檢視器（Cytoscape.js 畫分層架構圖；優先吃 architecture.json） |
| `SKILL.md` | 給 Claude Code 看的技能說明（含階段二語意分析步驟） |

## 誠實邊界（fail-closed）

- 讀不懂的檔案會誠實標「未知」（節點邊框轉紅／橙），不臆測。
- 依賴解析涵蓋 Python 與 TypeScript/JavaScript；其他語言計入大小但不畫依賴線。
- `architecture.json` 是 Claude 的語意推測，可能有誤；以結構掃描的事實為基礎。
- 大專案自動聚合到頂層套件這一層；工具/測試層預設隱藏，右上可開。
