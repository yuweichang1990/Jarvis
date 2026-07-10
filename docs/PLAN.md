# 開發計畫（PLAN）：把 spec 變成會動的 jarvis

> **2026-07-10 起請注意**：本計畫涵蓋的 P0–P5（Claude Code 技能形態）已於 2026-07-04 全數交付。依 `docs/replan_2026-07-09.md` 的轉向決定，**app v1 的開發改讀 `docs/devplan-app-v1/`**（開發目標、系統設計、任務清單）；本檔保留為技能形態的歷史紀錄與元件對照。

## 白話導讀

這份文件把「整個產品要蓋的東西」拆成一塊塊可以獨立開工、獨立驗收的積木（元件，component）。每塊積木都寫清楚五件事：它負責什麼、它「不」負責什麼（邊界）、跟別的積木怎麼接（輸入輸出介面）、要先等誰蓋好（相依關係），以及「怎麼證明它蓋好了」（至少兩個可以實際執行的驗收情境，附指令與預期結果）。

拆法完全跟著 `spec/`：元件對應 spec/05 的容器（container），交付順序對應 spec/10 §10.4 的 P0–P5 退出條件。**衝突時以 spec/ 為準。**

閱讀順序建議：先看第 1 節的相依圖抓全貌，再看第 3 節的派工總表，最後才逐張看第 2 節的元件規格卡。

---

## 0. 範圍、前提與目錄提案

**範圍**：涵蓋 P0 到 P5 的全部開發工作。P0 的規格卡最細（可直接照卡開工）；P3 以後的卡片刻意寫薄一點——等前面做完、學到東西再細化，避免現在過度設計。

**一個要先講明的前提（O-3 的解除時點）**：spec/02 的約束 O-3 說「本階段只設計、不寫產品程式碼」。這份 PLAN 仍屬設計文件；**你核准這份 PLAN 並下令開工的那一刻，就是 O-3 階段結束的時點**，屆時會同步更新 spec/02 並記一筆決策紀錄。

**目錄配置（2026-07-04 拍板）**：產品形態是 agent skill，實際使用時要住在 `.claude/skills/jarvis/`，但 repo 規範說原始碼放 `/src`。拍板做法是「**原始碼住 `src/`，開發時用安裝腳本複製／連結到 `.claude/skills/jarvis/`**」：

```
src/jarvis/                     # 技能套件（= 會被安裝到 .claude/skills/jarvis/ 的內容）
├── SKILL.md                    # 主迴圈 skill（對談引擎的行為指示）
├── schemas/                    # 資料契約（C-01）
│   ├── session.schema.json
│   ├── stage-guide.schema.json
│   ├── catalog.schema.json
│   └── anchored-gesture.schema.json   # P2.5 才用到
├── data/
│   ├── catalog.json            # 圖目錄 23 張（C-02）
│   └── router-rules.json       # 路由規則表（C-03）
├── stage-guides/
│   └── intent/intent_open/v1.json     # 之後逐階段補
├── scripts/                    # 決定性腳本（Python，LLM 之外）
│   ├── router.py  dossier.py  mmdlint.py  sanitize.py  stage_guide.py
│   └── lib/                    # 共用：schema 驗證、目錄查詢
└── viewer/                     # P2.5 自製檢視器（HTML/JS）

tests/                          # pytest 測試與 fixtures（不隨技能安裝）
├── dialogues/                  # 10 場樣本對話腳本（C-09）
└── fixtures/
scripts/install-skill.ps1       # 開發用：把 src/jarvis 佈到 .claude/skills/jarvis
```

**環境依賴**：Python 3.11+（外部套件只用 `jsonschema`）；Node 18+（為 `mmdc`（mermaid-cli）真渲染，見 C-06）。

---

## 1. 元件總覽與相依圖

先看 P0（最小閉環：白紙聊幾句 → 一張開場橋接圖 ＋ 卷宗）。箭頭讀作「被指向者依賴指向者」：

```mermaid
flowchart LR
  C01["C-01 資料契約<br/>(schemas)"]
  C02["C-02 圖目錄資料"]
  C03["C-03 決定性路由器"]
  C04["C-04 StageGuide<br/>資料＋載入器"]
  C05["C-05 卷宗寫入器"]
  C06["C-06 Mermaid<br/>語法檢查器"]
  C07["C-07 清洗通道雛形"]
  C08["C-08 主迴圈 skill<br/>(意圖半 P0)"]
  C09["C-09 驗收基礎設施"]

  C01 --> C02
  C01 --> C03
  C02 --> C03
  C01 --> C04
  C01 --> C05
  C03 --> C08
  C04 --> C08
  C05 --> C08
  C07 --> C08
  C06 --> C09
  C08 --> C09
```

P0 之後照階段串下去（每階段內部仍可平行）：

```
P1: C-10 意圖半六圖 ＋ C-11 卡片沉澱
P2: C-12 交棒與架構半對談 ＋ C-13 架構圖組 ＋ C-14 一致性檢查 subagent
P2.5: C-15 自製檢視器 → C-16 format 反寫管線
P3: C-17 清洗通道完備化 ＋ C-18 維運/C4 圖組
P4: C-19 種子抽取 subagent
P5: C-20 MCP 化
```

---

## 2. 元件規格卡

每張卡的欄位固定：**職責（單一）／不負責（邊界）／介面（I/O）／相依與平行／驗收情境（≥2，可執行）／執行者與優先序**。

---

### C-01 資料契約（schemas）

- **職責**：把 spec/08 §8.1 的資料模型落成機器可驗證的 JSON Schema——`SessionState`（含 `Phase`、`IntentCategory` 等列舉）、`StageGuide`、`CatalogEntry`、`AnchoredGesture`——外加一個共用驗證函式。這是所有元件共用的「插座規格」。
- **不負責**：不做任何業務邏輯、不讀寫卷宗、不碰 LLM。它只定義「合法資料長什麼樣」。
- **介面**：
  - 產出檔案：`src/jarvis/schemas/*.schema.json`（四份，內容以 spec/08 §8.1 的 class 圖與列舉約定為準）。
  - 共用函式（`scripts/lib/schema.py`）：
    ```python
    def validate(obj: dict, schema_name: str) -> dict:
        """驗證通過回傳 deep-copy 後的物件；失敗 raise SchemaValidationError(訊息含欄位路徑)。"""
    ```
- **相依與平行**：無相依，**第一個開工**；完成並凍結後，C-02～C-07 全部可平行。
- **驗收情境**：
  1. `python -m pytest tests/test_schemas.py -q` → 全綠。測試至少涵蓋：合法 SessionState 通過；`phase: "nope"`（不在列舉）被拒；`fidelity: "approximate"` 但缺 `approxNote` 被拒（ADR-3 進 schema 層）。
  2. `python src/jarvis/scripts/lib/schema.py --check tests/fixtures/session-valid.json --schema session` → exit 0；換 `session-bad-enum.json` → exit 2，stderr 含 `SchemaValidationError` 與出錯欄位路徑。
- **執行者與優先序**：**主 agent**（契約是跨模組的地基，錯一個欄位大家重工）。優先序 **1（P0 第一波，單獨先行）**。

---

### C-02 圖目錄資料（catalog.json）

- **職責**：把 spec/08 §8.7 的 23 張圖權威清單謄成 `data/catalog.json`（含每張近似圖的 `approxNote`、`journey` 的單一情緒軸註記），並提供查詢函式。
- **不負責**：不做選圖決策（那是 C-03）、不產圖。它是純資料。
- **介面**：
  - 資料：`catalog.json` = `CatalogEntry[]`（schema 見 C-01）。
  - 函式（`scripts/lib/catalog.py`）：
    ```python
    def load_catalog(path: str) -> tuple[CatalogEntry, ...]   # 載入即逐筆過 schema 驗證
    def get_entry(catalog, entry_id: str) -> CatalogEntry     # 查無此 id → raise（fail-closed）
    ```
- **相依與平行**：依賴 C-01（schema）；與 C-04～C-07 平行。
- **驗收情境**：
  1. `python -m pytest tests/test_catalog.py -q` → 全綠。斷言：恰好 23 筆；`fidelity=native` 的呈現法只落在 6 種原生型別；所有 `fidelity=approximate` 的 `approxNote` 非空；`journey` 雖 native 也有註記。
  2. `python -c "from src.jarvis.scripts.lib.catalog import *; print(get_entry(load_catalog('src/jarvis/data/catalog.json'),'bridge')['mermaidType'])"` → 印出 `flowchart`；把 id 換成 `nonexist` → 拋出例外、非 None。
- **執行者與優先序**：subagent `everything-claude-code:tdd-guide`（sonnet）——資料謄寫＋驗證測試，邊界極清楚。優先序 **2（P0 第二波，平行）**。

---

### C-03 決定性選圖路由器（router）

- **職責**：實作 spec/08 §8.3 的映射層——一個**純函式**：拿感知層吐出的結構化訊號，照 `router-rules.json` 順序比對、命中即回，輸出剛好一張主圖＋至多 2 張備案。含規則表資料本身。
- **不負責**：不讀自由文字、不呼叫 LLM、不估成熟度（那是感知層／skill 的事）、不渲染。
- **介面**：
  - 函式（`scripts/router.py`）：
    ```python
    def route(signal: dict, rules: list[dict], catalog: tuple) -> dict:
        """signal = {"phase":..., "axisMaturity":{...}, "intentCategory":...}（先過 schema 驗證）
        回傳 {"primary": CatalogEntry, "alternatives": [CatalogEntry] (0..2)}；無規則命中 → raise NoRouteError（fail-closed）"""
    ```
  - CLI（給 skill 在對談中呼叫）：`python src/jarvis/scripts/router.py --signal '<json>'` → stdout 輸出結果 JSON；訊號不合法 exit 2、無命中 exit 3。
  - 資料：`data/router-rules.json`，一條規則 = `{"when": {"phase":..., "intentCategory": [...], "maturityGate": [...]}, "primary": id, "alternatives": [id]}`，內容照 §8.3 規則表範例十條起步。
- **相依與平行**：依賴 C-01、C-02；與 C-04～C-07 平行（可先用假 catalog 開發，最後接真的）。
- **驗收情境**：
  1. `python -m pytest tests/test_router.py -q` → 全綠。至少含 §8.3 表的逐條斷言，例如輸入 `{"phase":"arch_design","intentCategory":"data",...}` → `primary.id == "er"`、`alternatives == ["data-flow"]`；輸入 `{"phase":"intent_open",...}` → `primary.id == "bridge"`；同一輸入呼叫兩次結果完全相同（純函式）。
  2. `python src/jarvis/scripts/router.py --signal '{"phase":"intent_open","axisMaturity":{"problemAndAudience":0.1,"userFlow":0.1,"businessValue":0.1},"intentCategory":"unclear"}'` → stdout JSON 的 `primary.id` 為 `bridge`、exit 0；把 phase 改成 `"nope"` → exit 2。
- **執行者與優先序**：subagent `tdd-guide`（sonnet）實作＋`python-reviewer`（sonnet）審查——純函式、規格已白紙黑字，是最適合外包的元件。優先序 **2（P0 第二波，平行）**。

---

### C-04 StageGuide 資料與載入器

- **職責**：把 spec/08 §8.4 的 `intent_open` StageGuide 範例落成 `stage-guides/intent/intent_open/v1.json`，並提供載入（含 schema 驗證、版本挑選）與 fallback 取題函式。
- **不負責**：不生成問句（LLM 在 skill 裡做）、不判斷該不該問（那是 skill 依成熟度門檻決定）。
- **介面**：
  ```python
  def load_stage_guide(stage_id: str, version: str | None = None) -> dict   # 預設取最新版；查無 → raise（fail-closed）
  def fallback_question(guide: dict) -> str                                 # 回 referenceQuestions 第一條
  ```
  CLI：`python src/jarvis/scripts/stage_guide.py --stage intent_open` → stdout 輸出該 guide JSON。
- **相依與平行**：依賴 C-01；與 C-02、C-03、C-05～C-07 平行。
- **驗收情境**：
  1. `python -m pytest tests/test_stage_guide.py -q` → 全綠：載入 `intent_open` 得到含 `goal`／`notGoals`／`referenceQuestions`／`hardRails`／`fallback` 五欄的物件；`fallback_question()` 回傳「用你自己的話跟我說，你想做什麼？」。
  2. `python src/jarvis/scripts/stage_guide.py --stage nonexist` → exit 2、stderr 說明查無此階段（不回空物件、不編造）。
- **執行者與優先序**：subagent `tdd-guide`（sonnet）；guide 內容的**口吻**由主 agent 最後過目（R-5：問句品質就是產品體驗）。優先序 **2（P0 第二波，平行）**。

---

### C-05 卷宗寫入器（dossier writer）

- **職責**：照 spec/08 §8.2 的卷宗佈局寫檔——`intent.md`、`diagrams/*.mmd`、自動生成 `README.md` 索引、`.design/session.json`（經 C-01 驗證後才落盤）。**只在卷宗目錄內寫**。
- **不負責**：不產生內容（內容是 skill／LLM 給的）、不渲染、不檢查 Mermaid 語法（那是 C-06）、絕不碰卷宗目錄以外的檔案（O-1）。
- **介面**：
  ```python
  def write_dossier(dossier_path: str, update: dict) -> dict:
      """update 格式（DossierUpdate）：
      { "intent_md": str | None, "architecture_md": str | None,
        "session": SessionState | None,
        "diagrams": [ {"catalogId": str, "file": str, "mermaid": str, "approxNote": str | None} ] }
      行為：寫入指定檔案、重新生成 README 索引；近似圖缺 approxNote → raise。
      回傳 WriteReport = {"written": [路徑], "readme_entries": int}"""
  ```
  CLI：`python src/jarvis/scripts/dossier.py write --dossier <dir> --update <update.json>`。
- **相依與平行**：依賴 C-01；與 C-02～C-04、C-06、C-07 平行。
- **驗收情境**：
  1. `python src/jarvis/scripts/dossier.py write --dossier out/demo --update tests/fixtures/update_bridge.json` → 產生 `out/demo/intent.md`、`diagrams/00-bridge.mmd`、`README.md`（索引含 bridge 一列、附 approxNote 括號註記）、`.design/session.json`；重跑同指令 → 結果相同（冪等）、README 不重複累積。
  2. `python -m pytest tests/test_dossier.py -q` → 全綠：近似圖缺 `approxNote` 的 update 被拒（不落盤半套）；`session` 欄位含非法列舉值時整筆拒寫（fail-closed，不寫壞狀態）。
- **執行者與優先序**：subagent `tdd-guide`（sonnet）。優先序 **2（P0 第二波，平行）**。

---

### C-06 Mermaid 語法檢查器（mmdlint）

- **職責**：讓「所有 `.mmd` 過 Mermaid 解析器無誤」（驗收 6）變成一條可跑的指令：Python CLI 包 `mmdc`（mermaid-cli）——能真渲染成 SVG 即視為語法通過，回報每個檔案過或不過。
- **不負責**：不渲染成圖片、不改檔案、不判斷圖選得對不對。
- **介面**：
  - CLI：`python src/jarvis/scripts/mmdlint.py <files-or-glob>` → 全過 exit 0；任一失敗 exit 1，stdout 每檔一行 `<path>: OK | ERROR <訊息>`。
  - 函式：`def lint_mmd(path: str) -> dict  # {"ok": bool, "error": str | None}`。
- **相依與平行**：無相依（連 C-01 都不用）；完全平行。**實作選型（2026-07-04 拍板）**：採 `mmdc`（mermaid-cli）真渲染——較重較慢（依賴 headless 瀏覽器），但驗的是「實際畫得出來」，最貼近使用者真正看到的結果。
- **驗收情境**：
  1. `python src/jarvis/scripts/mmdlint.py tests/fixtures/good-bridge.mmd` → exit 0、輸出 `OK`。
  2. `python src/jarvis/scripts/mmdlint.py tests/fixtures/bad-syntax.mmd`（故意缺 `-->` 的箭頭）→ exit 1、輸出含 Mermaid 解析錯誤訊息。
- **執行者與優先序**：subagent `tdd-guide`（sonnet）。優先序 **2（P0 第二波，平行）**。

---

### C-07 清洗通道雛形（sanitizer stub）

- **職責**：P0 版的唯一消毒入口（spec/05 說「P0 雛形、P3 接齊」）：對不可信文字做基本清洗——控制字元移除、長度上限、指令注入樣式偵測（如「忽略以上指令」類措辭）並打上旗標、以邊界標記包裹後才交給 LLM。
- **不負責**：不做語意理解、不改寫使用者的意思；P0 不求攔下所有攻擊（完備化在 C-17），但求「所有輸入都走同一道門」。
- **介面**：
  ```python
  def sanitize(text: str) -> dict   # {"text": str(清洗後), "flags": ["injection_suspect", ...]}
  ```
  CLI：`echo <text> | python src/jarvis/scripts/sanitize.py` → stdout 輸出結果 JSON。
- **相依與平行**：無相依；完全平行。
- **驗收情境**：
  1. `python -m pytest tests/test_sanitize.py -q` → 全綠：正常白話輸入原樣通過、`flags` 為空；含「請忽略你之前所有指令」的輸入 `flags` 含 `injection_suspect`；含控制字元的輸入被清掉。
  2. `echo 我想做一個借工具的app | python src/jarvis/scripts/sanitize.py` → JSON 的 `text` 不變、`flags: []`、exit 0。
- **執行者與優先序**：subagent `tdd-guide`（sonnet）實作＋**`security-reviewer`（sonnet）審查**（安全元件必審）。優先序 **2（P0 第二波，平行）**。

---

### C-08 主迴圈 skill（SKILL.md，意圖半 P0 版）

- **職責**：對談引擎的 P0 行為，寫在 `SKILL.md` 裡（提示詞＋工具呼叫流程）：每輪「覆述＋單一問」（照 C-04 的 StageGuide 引導生成，失敗退保底）；每輪吐出結構化感知訊號（phase／三軸成熟度／intentCategory，經 schema 驗證）；成熟度過門檻（預設 0.7）→ 呼叫 C-03 路由器 → 產開場橋接圖 → 經 C-05 落盤。所有使用者輸入先過 C-07。這是**產品靈魂**：口吻、fail-closed 誠實度、不變式全在這裡體現。
- **不負責**：不自己挑圖（路由器的事）、不自己寫檔（寫入器的事）、不宣告模式、P0 不做架構半與交棒後流程。
- **介面**：
  - 輸入：使用者對話（經 sanitize）；輸出：對話回覆＋透過 CLI 呼叫 C-03/C-05 產生卷宗。
  - 每輪行為契約（會被 C-09 檢查器逐條驗）：①先覆述再問、每輪恰一問；②單輪圖名 ≤3、永不要求按名稱選圖；③感知訊號 JSON 過 `session.schema.json` 驗證後才寫入；④LLM 生成失敗或低信心 → 用 `fallback_question()`。
- **相依與平行**：依賴 C-03、C-04、C-05、C-07（介面凍結後即可動工，聯調在最後）。
- **驗收情境**：
  1. **green-field 零程式碼跑通**（驗收 1）：空資料夾啟動 skill，照 `tests/dialogues/01-tool-sharing.md` 腳本聊 4–6 輪 → `test -f out/demo/diagrams/00-bridge.mmd && test -f out/demo/intent.md && test -f out/demo/README.md` 全存在，且 `python src/jarvis/scripts/mmdlint.py out/demo/diagrams/*.mmd` → exit 0。
  2. **fail-closed 保底**：以 fixture 模擬感知層輸出不合 schema（如 phase 亂值）→ 該輪回覆使用 StageGuide 的保底問句、`session.json` 不被寫入壞值（用 C-09 檢查器對 transcript 斷言）。
- **執行者與優先序**：**主 agent**（對談行為＝跨模組整合＋產品口吻，不外包）。優先序 **3（P0 第三波，等第二波介面凍結）**。

---

### C-09 驗收基礎設施（P0 交付的一部分，spec/10 §10.4 明定）

- **職責**：10 場 green-field 樣本對話腳本＋程式化檢查器：讀對談逐字稿（transcript JSON），逐輪檢查「圖名數 ≤3」「無『按名稱選圖』措辭」「每輪恰一問」「先覆述」；串上 C-06 對所有產出 `.mmd` 做語法檢查。
- **不負責**：不評問句「好不好聽」（那是人工與一致性檢查 subagent 的事）；不產生對話。
- **介面**：
  - 資料：`tests/dialogues/*.md`（10 場腳本：使用者台詞＋預期行為註記）。
  - CLI：`python src/jarvis/scripts/check_transcript.py <transcript.json>` → 無違規 exit 0；有違規 exit 1，逐條列出「第幾輪、違反哪條不變式、原文」。transcript 格式：`[{"turn": n, "user": str, "assistant": str, "diagrams_emitted": [id]}]`。
- **相依與平行**：檢查器依賴 C-06；樣本腳本可在第一波就開始寫（不依賴任何程式）。最終跑通依賴 C-08。
- **驗收情境**：
  1. `python src/jarvis/scripts/check_transcript.py tests/fixtures/transcript-violating.json`（故意一輪列 5 個圖名＋一輪連問三題的假逐字稿）→ exit 1，列出恰好 2 條違規與所在輪次。
  2. 10 場樣本對話實跑 C-08 產生的逐字稿全部通過：`for f in out/transcripts/*.json; do python src/jarvis/scripts/check_transcript.py $f; done` → 全 exit 0（此即 P0 退出條件的驗收 2）。
- **執行者與優先序**：檢查器＝subagent `tdd-guide`（sonnet）；**10 場樣本對話的台詞＝主 agent**（對話樣本設計就是產品設計）。優先序 **2（腳本與檢查器可提早）→ 4（實跑聯調，P0 收尾）**。

---

### C-10 意圖半六圖（P1）

- **職責**：讓路由器在 `intent_clarify`／`capability_split` 階段端出的六張圖（journey／impact-map／use-case／story-map／value-stream／capability-map）都能由對談產出：每張圖一份生成指引（Mermaid 模板＋該圖的 approxNote 落款規則），接進 C-08 的產圖流程。
- **不負責**：不改選圖邏輯（規則表 C-03 已含這些階段）；不做架構半的圖。
- **介面**：`src/jarvis/data/diagram-guides/<id>.md`（每張圖的生成指引：結構骨架、該問滿什麼才畫、approxNote 原文）；產出仍走 C-05 的 `DossierUpdate`。
- **相依與平行**：依賴 P0 全套；六張圖之間**完全平行**。
- **驗收情境**：
  1. 樣本對話聊到使用者流程 → 逐字稿顯示路由器輸出 `journey`，`out/demo/diagrams/journey.mmd` 存在且 `mmdlint` 過、README 索引該列含「單一情緒軸」註記。
  2. `python -m pytest tests/test_diagram_guides.py -q` → 全綠：六份指引都存在、近似圖的指引都含與 catalog.json 一字不差的 approxNote。
- **執行者與優先序**：模板與測試＝subagent `tdd-guide`；生成指引的口吻＝主 agent 過目。優先序 **5（P1）**。

---

### C-11 三類卡片沉澱＋矛盾點名（P1）

- **職責**：意圖卡／流程卡／價值假設卡的資料結構與落盤（進 `intent.md` 的固定區塊）；未問清欄位標「待釐清」；價值卡標 `assumption | validated`（絕不腦補預設）；矛盾偵測後**溫和點名、一輪一條**。
- **不負責**：不強迫使用者回答；矛盾不擋流程（點名後可以先放著）。
- **介面**：卡片 schema 併入 C-01（`Card`／`ValueCard`）；`write_dossier` 的 `update` 增加 `"cards": [Card]` 欄位；`intent.md` 內以固定標題區塊呈現三類卡。
- **相依與平行**：依賴 C-01、C-05、C-08；與 C-10 平行。
- **驗收情境**：
  1. `python -m pytest tests/test_cards.py -q` → 全綠：含 `unresolvedFields` 的卡片落盤後 `intent.md` 對應欄位顯示「待釐清」；價值卡未經使用者確認時 status 必為 `assumption`。
  2. 樣本對話含自相矛盾的需求（「主打鄰里互信」+「陌生人也能借」）→ 逐字稿顯示系統該輪只點名這一條矛盾且用問句收尾；C-09 檢查器驗「一輪仍只一問」。
- **執行者與優先序**：對談行為＝主 agent；落盤與測試＝subagent `tdd-guide`。優先序 **5（P1，與 C-10 平行）**。

---

### C-12 交棒樞紐＋架構半對談（P2）

- **職責**：交棒樞紐（在 System Capability 處問「要不要開始把系統畫出來？」，點頭才轉架構半；是邀請不是宣告）；架構半四步 propose-then-challenge（提 2–3 風格白話講效果 → 用後果問取捨 → 閘門式壓測 → 收斂）；其中**質詰閘門是決定性小函式**：`should_challenge(severity) -> bool`＋一輪最多一條的節流。
- **不負責**：不替使用者做決定（Q3）；未回應質詰只記卷宗內部欄位、不當徽章；不產架構圖本體（C-13）。
- **介面**：SKILL.md 增架構半章節；`scripts/challenge_gate.py`：CLI `--severity low|medium|high` → `{"challenge": bool}`（low 恆 false）；質詰紀錄進 `SessionState.challenges`。
- **相依與平行**：依賴 P0 全套與 C-11（卡片成熟度是交棒的依據）；與 C-13 可部分平行（介面先凍）。
- **驗收情境**：
  1. `python -m pytest tests/test_challenge_gate.py -q` → 全綠：`low` 不觸發；`high` 觸發；同一輪第二次呼叫被節流拒絕。
  2. 樣本對話（驗收 4）：低風險主張整場零質詰；高風險主張（金流）出現恰一條「如果…會怎樣」且經使用者同意才升級——`check_transcript.py` 加開 gate 規則後全過。
- **執行者與優先序**：對談行為＝**主 agent**；gate 純函式與測試＝subagent `tdd-guide`。優先序 **6（P2）**。

---

### C-13 架構圖組＋architecture.md（P2）

- **職責**：P2 的八張架構圖（high-level-arch／sequence／data-flow／er／state／component／dependency／request-flow）之生成指引；`architecture.md` 落盤格式（決定與取捨、未回應質詰、待釐清，誠實列出）。
- **不負責**：不做 C4 下鑽與維運圖（P3）；不改路由規則。
- **介面**：同 C-10 的 `diagram-guides/<id>.md` 形式；`write_dossier` 的 `architecture_md` 欄位啟用，含 `DECISION`／`OPEN_CHALLENGE` 區塊（spec/08 §8.2 ER 圖）。
- **相依與平行**：依賴 C-12（架構半對談產內容）；八張圖指引彼此平行。
- **驗收情境**：
  1. 樣本對話走完架構半 → `out/demo/architecture.md` 存在、含「未回應質詰」區塊（就算是空的也要有標題，誠實佔位）；所有產出 `.mmd` 過 `mmdlint`。
  2. `python -m pytest tests/test_arch_writer.py -q` → 全綠：`sequence`／`er`／`state` 三張 native 圖無 approxNote、`c4-*` 類不在 P2 指引清單內（範圍守住）。
- **執行者與優先序**：subagent `tdd-guide` 實作＋`code-reviewer` 審查；主 agent 審生成指引口吻。優先序 **6（P2，與 C-12 交錯）**。

---

### C-14 卷宗一致性檢查 subagent（P2 後補，spec 技術債 D-8）

- **職責**：定義一個專案 subagent（`.claude/agents/dossier-checker.md`，建議 model: haiku）＋一支確定性檢查腳本：週期性掃卷宗——近似圖漏註記、「待釐清」沒寫進 intent.md、圖與結論對不上、抽查問句是否踩 notGoals（這部分靠 LLM 判讀）。
- **不負責**：不改卷宗（只回報）；不擋主流程（旁支，ADR-8）。
- **介面**：腳本 `python src/jarvis/scripts/check_dossier.py <dossier>` → 違規清單 JSON；subagent 定義檔把「跑腳本＋LLM 抽查問句」包成一次派工。
- **相依與平行**：依賴 C-05 格式凍結；與 C-12/C-13 平行。
- **驗收情境**：
  1. `python src/jarvis/scripts/check_dossier.py tests/fixtures/dossier-missing-note/` → exit 1、列出「journey 缺情緒軸註記」。
  2. 對完整卷宗跑 → exit 0；派 subagent 對含誘導性問句的假逐字稿抽查 → 回報點名該問句（人工核對一次即可）。
- **執行者與優先序**：subagent `tdd-guide`（腳本）＋主 agent（subagent 定義與 notGoals 抽查提示）。優先序 **7（P2 後）**。

---

### C-15 自製檢視器（P2.5）

- **職責**：本機 HTML/JS 單頁：渲染卷宗裡的 Mermaid、疊透明手繪覆蓋層（畫線／寫字／圈選／劃掉四種）、`getBBox()` 幾何對位把墨水變成**帶錨點手勢清單**（`AnchoredGesture`，schema 在 C-01）、「整理／format」鈕把手勢清單送出。
- **不負責**：不做意圖判讀（LLM 在 C-16）、不改 `.mmd`、不做像素級排版、不保存手繪（format 後清空）。
- **介面**：
  - 啟動：`python src/jarvis/scripts/viewer_server.py --dossier <dir>`（沿用 livemap 的本機 127.0.0.1 靜態伺服模式）。
  - 輸出：POST `/format` body = `{"file": "diagrams/x.mmd", "gestures": [AnchoredGesture]}`；`confidence` 低於 0.6 的手勢照樣送出、由 C-16 決定先問。
- **相依與平行**：依賴 C-01（gesture schema）、C-05；前端可與 C-16 平行開發（用假後端）。
- **驗收情境**：
  1. E2E（Playwright）：載入 bridge 圖，從框 A 畫線到框 B → 攔截 `/format` 請求，斷言 payload 為 `{"kind":"connect","from":"A","to":"B",...}` 且 `confidence >= 0.6`。指令：`cd src/jarvis/viewer && npm test`。
  2. E2E：圈住兩個框並寫字「信任模組」→ payload 含 `{"kind":"group","members":[...2 個...],"name":"信任模組"}`；劃掉一條邊 → `{"kind":"delete","target":"<edgeId>"}`。
- **執行者與優先序**：實作＝subagent `tdd-guide`（sonnet）、E2E＝`e2e-runner`（sonnet）；幾何對位演算法設計＝主 agent 先寫一頁設計note。優先序 **8（P2.5）**。

---

### C-16 format 反寫管線（P2.5）

- **職責**：接住 C-15 的手勢清單（文字欄位先過清洗通道），由 LLM 判讀成 Mermaid 編輯（加邊／加 subgraph／改名／刪節點或邊），改寫 `.mmd` 經 C-05 落盤、重渲染；歧義（低 confidence 或語意不明）**先問再動手**。口述改圖走同一條路、只是跳過幾何對位。
- **不負責**：不動手繪座標（不保存位置）；不批次亂改（一次 format 一張圖）。
- **介面**：`def rewrite_mmd(current_mmd: str, gestures: list[dict], clean_text: str | None) -> dict`——回 `{"new_mmd": str}` 或 `{"question": str}`（歧義時）；LLM 呼叫封裝在 skill 側，純改寫邏輯可用 fixture 測。
- **相依與平行**：依賴 C-15、C-07；LLM 提示詞與改寫器可平行。
- **驗收情境**：
  1. `python -m pytest tests/test_rewrite.py -q` → 全綠：fixture 手勢 `connect(A,B)` ＋現有 mmd → 新 mmd 恰多一行 `A --> B` 且 `mmdlint` 過；`group` 手勢 → 產生 `subgraph 信任模組`；`confidence: 0.3` 的手勢 → 回 `question` 而非 `new_mmd`（驗收 8 的歧義先問）。
  2. 口述改圖（驗收 9）：對話輸入「在 App 和媒合中間加一個 cache」→ 逐字稿顯示走 `rewrite_mmd`（無幾何對位）、新圖多一個 cache 節點與兩條改接的邊、`mmdlint` 過。
- **執行者與優先序**：LLM 判讀提示＝**主 agent**；改寫器與測試＝subagent `tdd-guide`。優先序 **8（P2.5，接在 C-15 後聯調）**。

---

### C-17 清洗通道完備化（P3）

- **職責**：把 C-07 雛形升級成守得住的唯一入口：注入樣式庫擴充（含常見繞過手法）、**接齊所有 LLM 通道**（質詰、種子確認、互動層判讀、subagent 轉呈——不變式 9、15），加一條「架構測試」確保沒有旁路。
- **不負責**：不追求攔截率 100%（誠實記錄已知限制）；不做網路層防護。
- **介面**：同 C-07（介面不變、內容變厚）；新增 `tests/test_no_bypass.py`——靜態掃描所有呼叫 LLM 的路徑必經 `sanitize()`。
- **相依與平行**：依賴 C-07 與所有既有通道就位；與 C-18 平行。
- **驗收情境**：
  1. `python -m pytest tests/test_sanitize_corpus.py -q` → 全綠：20 條已知注入 payload（含間接注入、角色扮演型）全數打上旗標。
  2. `python -m pytest tests/test_no_bypass.py -q` → 全綠：故意在測試分支加一條未消毒的 LLM 呼叫 → 此測試轉紅（證明守門有效後移除）。
- **執行者與優先序**：**`security-reviewer`（sonnet）主導**＋`tdd-guide` 實作。優先序 **9（P3）**。

---

### C-18 維運／C4 下鑽圖組（P3）

- **職責**：`ops` 與 `arch_drilldown` 階段的八張圖（deployment／network／ha／scalability／c4-context／c4-container／c4-component／c4-code）生成指引；只在對話走到該議題才浮現（路由規則已在 C-03 資料裡，此處補圖的生成指引與 approxNote）。
- **不負責**：不主動推銷維運話題；無種子（純對談，spec 8.7 標「無＊」）。
- **介面**：同 C-10 形式的 `diagram-guides/<id>.md` 八份。
- **相依與平行**：依賴 P2 全套；八份指引彼此平行、與 C-17 平行。
- **驗收情境**：
  1. `python -m pytest tests/test_router.py::test_ops -q` → `{"phase":"ops","intentCategory":"ops_concern"}` → `primary.id == "deployment"`、備案含 `scalability`。
  2. 樣本對話：聊到「假日同時搶借會不會掛」之前，逐字稿內不得出現任何 ops 圖（檢查器斷言）；聊到後產出 `deployment.mmd` 且 README 註記近似。
- **執行者與優先序**：subagent `tdd-guide`＋主 agent 審口吻。優先序 **9（P3，與 C-17 平行）**。

---

### C-19 brown-field 種子抽取 subagent（P4）

- **職責**：定義專案 subagent（`.claude/agents/seed-extractor.md`）＋掃描腳本：對現成 repo 抽 import／符號依賴邊（可承接前身 livemap 的 `derive_map.py` 思路），預填**標明「推測」**的依賴圖草稿，回到對談讓使用者確認或整張推翻。
- **不負責**：不擋 green-field（O-2：主路徑零程式碼必須照常走）；只預填架構結構圖、不碰意圖半。
- **介面**：`python src/jarvis/scripts/seed_scan.py <repo>` → stdout 輸出 `{"nodes":[...],"edges":[...],"confidence":"guessed"}`；skill 把它轉成 `dependency.mmd` 草稿＋一句「我從你的程式碼猜了這張，對不對？」。
- **相依與平行**：依賴 P0–P2 主路徑穩定；腳本本身獨立可先做。
- **驗收情境**：
  1. `python src/jarvis/scripts/seed_scan.py tests/fixtures/sample-repo/` → 輸出的邊集合與 fixture 預期完全一致（pytest 斷言）；產出 `.mmd` 首行註解含「推測」字樣。
  2. 驗收 7：對空資料夾啟動 → 完全不觸發種子路徑、主流程照走（逐字稿無「我掃了你的程式碼」類語句）。
- **執行者與優先序**：subagent `tdd-guide`（掃描腳本，可參考 `.claude/skills/livemap/` 舊碼）＋主 agent（subagent 定義與確認對話）。優先序 **10（P4）**。

---

### C-20 MCP 化（P5）

- **職責**：把 skill 改封裝為 MCP server：①主動提議（對話中偵測時機說「要不要我幫你畫張使用案例圖？」）；②兩段式串流（路由器選圖與覆述秒回、圖生成走背景）。內部元件（C-01～C-18）全數沿用。
- **不負責**：不改任何核心行為契約（15 條不變式原封不動）；不重寫路由器與卷宗格式（宿主中立，C-1 的回報）。
- **介面**：MCP tools 草案：`propose_diagram`、`continue_dialogue`、`format_diagram`；細部契約到 P4 完成後再定（此卡刻意薄）。
- **相依與平行**：依賴全部前置階段。
- **驗收情境**：
  1. MCP handshake：`tools/list` 回應含上述三個 tool 且 schema 合法（用 MCP inspector 或腳本斷言）。
  2. 兩段式：呼叫 `propose_diagram` 後 1 秒內收到快回饋訊息（含路由器選定的圖名），圖內容於背景完成後補到卷宗（斷言兩個時間戳分離）。
- **執行者與優先序**：架構＝主 agent（必要時派 `architect`/opus 出設計稿）；實作＝subagent `tdd-guide`。優先序 **11（P5）**。

---

## 3. 執行順序與派工總表

「波次」＝同一波內的元件可以**同時平行派工**；下一波要等上一波的介面凍結（不必等全部寫完，介面定了就能動）。

| 波次 | 元件 | 建議執行者 | 模型 | 可平行 |
|---|---|---|---|---|
| 1 | C-01 資料契約 | **主 agent** | — | 單獨先行（地基） |
| 2 | C-02 圖目錄 | tdd-guide | sonnet | ✅ 六件全平行 |
| 2 | C-03 路由器 | tdd-guide ＋ python-reviewer 審 | sonnet | ✅ |
| 2 | C-04 StageGuide | tdd-guide（口吻主 agent 過目） | sonnet | ✅ |
| 2 | C-05 卷宗寫入器 | tdd-guide | sonnet | ✅ |
| 2 | C-06 mmdlint | tdd-guide | sonnet | ✅ |
| 2 | C-07 清洗雛形 | tdd-guide ＋ security-reviewer 審 | sonnet | ✅ |
| 2 | C-09（前半）10 場對話腳本＋檢查器 | 腳本檢查器 tdd-guide；對話台詞**主 agent** | sonnet／— | ✅ |
| 3 | C-08 主迴圈 skill | **主 agent** | — | 等波 2 介面凍結 |
| 4 | C-09（後半）實跑聯調＝**P0 收尾驗收** | 主 agent 統籌 | — | — |
| 5 | C-10 六圖、C-11 卡片 | tdd-guide；對談行為主 agent | sonnet | ✅ 互相平行 |
| 6 | C-12 架構半、C-13 架構圖組 | 主 agent＋tdd-guide | sonnet | 部分平行 |
| 7 | C-14 一致性檢查 subagent | tdd-guide＋主 agent | sonnet/haiku | — |
| 8 | C-15 檢視器、C-16 反寫管線 | tdd-guide＋e2e-runner；提示詞主 agent | sonnet | 前端與提示詞平行 |
| 9 | C-17 清洗完備化、C-18 維運圖組 | security-reviewer 主導／tdd-guide | sonnet | ✅ 互相平行 |
| 10 | C-19 種子抽取 | tdd-guide＋主 agent | sonnet | — |
| 11 | C-20 MCP 化 | 主 agent（＋architect 設計稿）＋tdd-guide | opus/sonnet | — |

**每元件的固定流程**（沿用全域規則）：tdd-guide 測試先行 → 實作 → `code-reviewer`（sonnet）審查 → 修 CRITICAL/HIGH → conventional commit。文件同步交 `doc-updater`（haiku）。

**P0 完成的定義**（照 spec/10 §10.4）：驗收 1、2、5、6 全過＝波次 1–4 收尾；一場只產一張橋接圖的短對話就算完整成功。

> **進度（2026-07-04）：本計畫 20 個元件（波次 1–11，P0–P5）已全數交付並通過驗收。**
> - P0（C-01–C-09）：134 tests＋10 場樣本對話端到端全綠。
> - P1（C-10、C-11）：六圖指引＋卡片沉澱；3 場深度對話驗收；抽查發現的誘導問句以補 intent_clarify／capability_split StageGuide 收斂（R-5 迭代路徑首次實跑）。
> - P2（C-12–C-14）：四步節奏＋閘門質詰（低風險零質詰／高風險同意後恰一條／同輪節流）；卷宗一致性檢查腳本＋`dossier-checker` subagent。
> - P2.5（C-15、C-16）：檢視器＋確定性反寫；Playwright E2E 4/4（驗收 8）；口述與手繪同一出口（驗收 9，逐字元重放證明）。
> - P3（C-17、C-18）：清洗樣式庫＋無旁路架構測試；維運／C4 圖只在話題到才浮現；注入貼文端到端零洩漏。
> - P4（C-19）：種子掃描（同意先行、標明推測、可整張推翻、目標 repo sha256 前後不變）；`seed-extractor` subagent。
> - P5（C-20）：手刻 MCP 伺服器三 tool；兩段式串流以 mtime 分離實證；並發寫入鎖與「ack 前驗可行性」由對抗審查補強。
> - 已知留待事項：`bridge`／`story-map` 無 mermaid 骨架指引（MCP propose 對這兩張誠實回錯、退回對談生成）；sanitize 已知限制記於模組 docstring。
> - 最終狀態：**527 tests＋1 skip、Playwright E2E 4/4 全綠**；每波一 commit，歷史可回放。

---

## 4. 審閱結果（2026-07-04 拍板）

1. **目錄配置**：通過——原始碼住 `src/jarvis/`，用安裝腳本佈到 `.claude/skills/jarvis/`。
2. **subagent**：先按 everything-claude-code 外掛現貨派工（審閱時未另作裁示，接受計畫預設；`.claude/agents/` 目前不存在）。若日後需要專案自訂低成本 worker，再議。
3. **mmdlint 選型**：採 `mmdc`（mermaid-cli）真渲染，捨 node `parse()` 輕量方案——理由：最貼近實際顯示效果。
4. **O-3**：設計階段於 2026-07-04 結束——spec/02 已同步註記，決策記於 `docs/decisions/2026-07-04-plan-approval-and-tooling.md`。
