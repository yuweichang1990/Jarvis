"""C-09 逐字稿程式化檢查器。

讀取對談逐字稿（JSON 陣列），逐輪檢查不變式 R1–R4、
對最後一輪加驗收場峰終重排（R5），
並根據 catalog 驗證產出圖的 id 是否合法。

CLI 用法：
    python src/jarvis/scripts/check_transcript.py <transcript.json> [--catalog <path>]

    結果乾淨 → stdout 印 "OK（N 輪，0 違規）"，exit 0。
    有違規  → 每條違規以 JSON 物件一行輸出到 stdout，exit 1。
    結構壞  → exit 2（fail-closed，不回傳半套結果）。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

# ─── 讓測試環境（conftest 已把 scripts/ 加入 sys.path）能直接匯入 ───
try:
    from lib.schema import SchemaValidationError, validate
    from lib.asset_paths import find_assets_dir
except ImportError:  # 直接執行時腳本目錄在 sys.path，可用相對匯入
    from lib.schema import SchemaValidationError, validate  # type: ignore[no-redef]
    from lib.asset_paths import find_assets_dir  # type: ignore[no-redef]


# ══════════════════════════════════════════════════
# 例外
# ══════════════════════════════════════════════════

class StructureError(Exception):
    """逐字稿 JSON 結構不合法（缺鍵、型別錯、turn 不連續等）。"""


class CatalogLoadError(Exception):
    """catalog 載入或驗證失敗。"""


# ══════════════════════════════════════════════════
# 工具函式
# ══════════════════════════════════════════════════

# 程式碼圍欄樣式：匹配 ```...``` 之間的內容（含跨行）
_CODE_FENCE_RE = re.compile(r"```.*?```", re.DOTALL)


def _strip_code_fences(text: str) -> str:
    """移除程式碼圍欄（```...```）內的所有文字，不計入規則比對。"""
    return _CODE_FENCE_RE.sub("", text)


def _token_in_text(token: str, text: str) -> bool:
    """判斷 token 是否出現在 text 中。

    - ASCII 英文 id（如 "bridge"、"er"）：用詞邊界 \\b 比對，避免誤匹配
      子字串（例如 "er" 誤命中 "user"、"server" 等）。
    - 中文名稱（非 ASCII）：直接子字串比對，因中文字元不會形成此類誤匹配。
    """
    if token.isascii():
        return bool(re.search(r"\b" + re.escape(token) + r"\b", text))
    return token in text


# ══════════════════════════════════════════════════
# catalog 工具
# ══════════════════════════════════════════════════

def build_catalog_index(catalog: list[dict]) -> dict[str, str]:
    """由 catalog 清單建立「圖名 / 英文 id → catalog id」對照表。

    同一個條目的中文 name 與英文 id 都對應到同一個 catalog id，
    確保 R1 統計時不重複計算。
    """
    index: dict[str, str] = {}
    for entry in catalog:
        cid: str = entry["id"]
        index[cid] = cid
        index[entry["name"]] = cid
    return index


def _load_catalog(path: Path) -> list[dict]:
    """從檔案載入並驗證 catalog（fail-closed）。"""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise CatalogLoadError(f"catalog 檔案載入失敗：{exc}") from exc
    try:
        return validate(data, "catalog")
    except SchemaValidationError as exc:
        raise CatalogLoadError(f"catalog 格式不符 schema：{exc}") from exc


# ══════════════════════════════════════════════════
# 結構驗證
# ══════════════════════════════════════════════════

_REQUIRED_KEYS = frozenset({"turn", "user", "assistant", "diagrams_emitted"})


def validate_structure(data: Any) -> list[dict]:
    """驗證逐字稿的 JSON 結構（fail-closed）。

    格式規則：
    - 必須是 JSON 陣列（list），且非空。
    - 每個元素必須是 dict，含 turn（int）、user（str）、
      assistant（str）、diagrams_emitted（list[str]）四個鍵。
    - turn 必須從 1 開始，每次遞增 1（不可跳號或重複）。

    通過回傳原 list；不合法 raise StructureError。
    """
    if not isinstance(data, list):
        raise StructureError(
            f"逐字稿必須是 JSON 陣列，實際型別：{type(data).__name__}"
        )
    if len(data) == 0:
        raise StructureError("逐字稿不可為空陣列")

    for i, item in enumerate(data):
        pos = i + 1  # 人類友善的位置標示（從 1 起算）

        if not isinstance(item, dict):
            raise StructureError(
                f"第 {pos} 個元素不是物件，型別：{type(item).__name__}"
            )

        missing = _REQUIRED_KEYS - set(item.keys())
        if missing:
            raise StructureError(
                f"第 {pos} 個元素缺少必要鍵：{', '.join(sorted(missing))}"
            )

        if not isinstance(item["turn"], int) or isinstance(item["turn"], bool):
            raise StructureError(
                f"第 {pos} 個元素的 turn 不是整數，型別：{type(item['turn']).__name__}"
            )
        if not isinstance(item["user"], str):
            raise StructureError(
                f"第 {pos} 個元素的 user 不是字串"
            )
        if not isinstance(item["assistant"], str):
            raise StructureError(
                f"第 {pos} 個元素的 assistant 不是字串"
            )
        if not isinstance(item["diagrams_emitted"], list):
            raise StructureError(
                f"第 {pos} 個元素的 diagrams_emitted 不是陣列"
            )
        for j, did in enumerate(item["diagrams_emitted"]):
            if not isinstance(did, str):
                raise StructureError(
                    f"第 {pos} 個元素的 diagrams_emitted[{j}] 不是字串"
                )

        expected_turn = pos
        if item["turn"] != expected_turn:
            raise StructureError(
                f"turn 不連續：第 {pos} 個元素的 turn={item['turn']}，期望 {expected_turn}"
            )

    return data  # 直接回傳原物件（呼叫端只讀，不需 deep copy）


# ══════════════════════════════════════════════════
# 規則函式（純函式，可獨立測試）
# ══════════════════════════════════════════════════

def check_r1(assistant_text: str, name_to_id: dict[str, str]) -> bool:
    """R1 不丟菜單：單輪出現的不同圖名數 > 3 → True（違規）。

    比對方式：程式碼圍欄外的文字中，找出哪些 catalog 的 name 或 id 有出現，
    再用 catalog id 去重計算不同圖的數量；超過 3 即違規。
    ASCII 英文 id（如 "er"）以詞邊界比對，避免誤命中 "user"、"server" 等子字串。
    """
    text = _strip_code_fences(assistant_text)
    mentioned_ids: set[str] = set()
    for token, cid in name_to_id.items():
        if _token_in_text(token, text):
            mentioned_ids.add(cid)
    return len(mentioned_ids) > 3


# R2 違規樣式清單（每條獨立，附中文說明）
_R2_PATTERNS: list[re.Pattern[str]] = [
    # 「請選一張／你挑一種／請選一個」等選圖要求
    re.compile(r"(請|你)(從中)?(選|挑)一?(張|個|種)"),
    # 「你要哪張圖／你要哪一張圖」
    re.compile(r"你要哪一?張圖"),
    # 「請選擇...圖」（中間允許最多 20 字）
    re.compile(r"請選擇.{0,20}圖"),
    # 「選哪...圖」（中間允許最多 5 字）
    re.compile(r"選哪.{0,5}圖"),
    # 「要哪...圖」（中間允許最多 5 字）
    re.compile(r"要哪.{0,5}圖"),
]


def check_r2(assistant_text: str) -> bool:
    """R2 不要求按名稱選圖：assistant 文字命中「按名稱選圖」樣式 → True（違規）。

    程式碼圍欄內的內容不計入比對。
    """
    text = _strip_code_fences(assistant_text)
    return any(pattern.search(text) for pattern in _R2_PATTERNS)


def check_r3(assistant_text: str) -> bool:
    """R3 每輪至多一問：問號數（？與 ?，圍欄外）≥ 2 → True（違規）。

    2026-07-04 放寬：從「非最後一輪恰一問」改為「任一輪至多一問」，
    對齊 spec 8.4「每輪單一問」的上限語意——使用者明講「別問了」時，
    該輪純交付（0 個問號）也合法；不再區分最後一輪與否。
    """
    text = _strip_code_fences(assistant_text)
    count = text.count("?") + text.count("？")
    return count >= 2


def check_r4(diagram_ids: list[str], catalog_ids: set[str]) -> list[str]:
    """R4 圖要存在：回傳 diagrams_emitted 裡不在 catalog 中的未知 id 清單。

    清單為空表示無違規；有任何未知 id 即各自產生一條 R4 違規。
    """
    return [did for did in diagram_ids if did not in catalog_ids]


# R5 收場標記（啟發式、從寬）：成果區塊與缺口區塊各自的辨識詞
_R5_ACHIEVEMENT_MARKERS = ("成果", "拿到了", "拿到的")
_R5_DEFICIT_MARKERS = ("還缺", "缺口")

# 清單項起頭樣式：-、*（不含 ** 粗體行）、•、「1.」「2)」「3、」、圈號數字
_R5_LIST_ITEM_RE = re.compile(r"^\s*(?:-|\*(?!\*)|•|\d+[.)、]|[①②③④⑤⑥⑦⑧⑨⑩])")

# 句子結束符：判斷「缺口句之後有沒有再接新句子」用
_R5_SENTENCE_END_RE = re.compile(r"[。！？!?]")

# 缺口詞要落在行首這麼多字以內，該行才算「在報缺口」；
# 落在句中的（例：鉤子句「下次回來，把還缺的歸還提醒畫出來」）不算。
_R5_DEFICIT_STATEMENT_MAX_OFFSET = 4


def _r5_first_marker_offset(line: str) -> int:
    """回傳行內最早出現的缺口詞位置；沒有缺口詞回 -1。"""
    hits = [line.find(m) for m in _R5_DEFICIT_MARKERS if m in line]
    return min(hits) if hits else -1


def check_r5(assistant_text: str) -> bool:
    """R5 收場峰終重排：收場不得「結束在缺口上」→ True（違規）。

    2026-07-12 收場峰終重排（docs/decisions/2026-07-12-closing-peak-end-reorder.md）：
    收場順序為「先報成果 → 照實列缺 → 收在成就與下一步鉤子」，
    最後一句必須回到成就與下一步，不能結束在缺口清單或缺口陳述上。

    啟發式、從寬（寧可放行、避免誤報）：
    - 同時認得出「成果」與「缺口／還缺」標記才判；標記不齊全一律放行。
    - 從尾巴往回認「最後一個區塊」：結尾連續的清單項＋其上第一個非清單行
      （區塊頭）。區塊頭在行首附近點名缺口才算缺口區塊——鉤子句在句中自然
      提到缺口詞（「下次回來，把還缺的…畫出來」）不算違規。
    - 區塊頭就是全文最後一行時，再看缺口句之後有沒有接新句子（成就＋鉤子）
      ——有就合規，沒有才算「結束在缺口陳述上」。
    只應該對最後一輪呼叫本函式；程式碼圍欄內的文字不計入。
    """
    text = _strip_code_fences(assistant_text)
    has_achievement = any(m in text for m in _R5_ACHIEVEMENT_MARKERS)
    has_deficit = any(m in text for m in _R5_DEFICIT_MARKERS)
    if not (has_achievement and has_deficit):
        return False

    lines = [line for line in text.splitlines() if line.strip()]
    idx = len(lines) - 1
    while idx >= 0 and _R5_LIST_ITEM_RE.match(lines[idx]):
        idx -= 1
    if idx < 0:
        return False  # 全文都是清單項，認不出區塊頭 → 從寬放行

    anchor = lines[idx].strip()
    offset = _r5_first_marker_offset(anchor)
    if offset < 0 or offset > _R5_DEFICIT_STATEMENT_MAX_OFFSET:
        # 最後區塊的頭不點名缺口（收在成就／鉤子），或缺口詞只在句中
        # 出現（鉤子句自然提及）→ 合規
        return False
    if idx < len(lines) - 1:
        return True  # 缺口區塊頭＋缺口清單收尾 → 違規
    # 區塊頭就是全文最後一行：缺口句之後還接了新句子（成就＋鉤子）→ 合規
    tail = anchor[offset:]
    end = _R5_SENTENCE_END_RE.search(tail)
    if end is not None and tail[end.end():].strip():
        return False
    return True  # 缺口陳述是全文最後的內容 → 違規


# ══════════════════════════════════════════════════
# 主檢查器
# ══════════════════════════════════════════════════

def check_transcript(turns: list[dict], catalog: list[dict]) -> list[dict]:
    """對已驗證結構的逐字稿執行 R1–R4 規則，回傳所有違規物件清單。

    違規物件格式：{"turn": int, "rule": str, "detail": str}

    空逐字稿（0 輪）沒有可檢查的內容，直接回傳空清單。
    """
    if not turns:
        return []

    name_to_id = build_catalog_index(catalog)
    catalog_ids: set[str] = {entry["id"] for entry in catalog}
    violations: list[dict] = []

    for item in turns:
        turn_num: int = item["turn"]
        assistant: str = item["assistant"]
        emitted: list[str] = item["diagrams_emitted"]

        # R1：不丟菜單
        if check_r1(assistant, name_to_id):
            violations.append(
                {
                    "turn": turn_num,
                    "rule": "R1",
                    "detail": "單輪出現超過 3 個不同圖名，違反不丟菜單原則（不變式 1）",
                }
            )

        # R2：不要求按名稱選圖
        if check_r2(assistant):
            violations.append(
                {
                    "turn": turn_num,
                    "rule": "R2",
                    "detail": "assistant 要求使用者按圖名選圖，違反不變式 1",
                }
            )

        # R3：每輪至多一問（上限語意，spec 8.4）
        if check_r3(assistant):
            text = _strip_code_fences(assistant)
            q_count = text.count("?") + text.count("？")
            violations.append(
                {
                    "turn": turn_num,
                    "rule": "R3",
                    "detail": (
                        f"問號數為 {q_count}，超過每輪單一問上限"
                        f"（任一輪至多 1 個問號，spec 8.4）"
                    ),
                }
            )

        # R4：圖要存在
        unknown = check_r4(emitted, catalog_ids)
        for unknown_id in unknown:
            violations.append(
                {
                    "turn": turn_num,
                    "rule": "R4",
                    "detail": f"diagrams_emitted 含未知圖 id：{unknown_id!r}",
                }
            )

    # R5：收場峰終重排——只檢查最後一輪
    final_turn = turns[-1]
    if check_r5(final_turn["assistant"]):
        violations.append(
            {
                "turn": final_turn["turn"],
                "rule": "R5",
                "detail": (
                    "收場結束在缺口清單上；最後一句應收在本場成就與"
                    "下一步鉤子（2026-07-12 收場峰終重排）"
                ),
            }
        )

    return violations


# ══════════════════════════════════════════════════
# CLI 進入點
# ══════════════════════════════════════════════════

_DEFAULT_CATALOG = (
    # assets/catalog.json（T-04 起兩形態共用資產搬到 assets/，相對層數隨
    # 執行位置而異，用 find_assets_dir 往上搜尋，不寫死層數）
    find_assets_dir(Path(__file__).resolve().parent) / "catalog.json"
)


def _main(argv: list[str] | None = None) -> int:
    # Windows 主控台預設 cp950，強制 UTF-8 以正確輸出中文
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description="逐字稿程式化檢查器（C-09）：R1–R5 不變式驗證"
    )
    parser.add_argument("transcript", help="逐字稿 JSON 檔路徑")
    parser.add_argument(
        "--catalog",
        default=str(_DEFAULT_CATALOG),
        help=f"圖目錄 JSON 路徑（預設：{_DEFAULT_CATALOG}）",
    )
    args = parser.parse_args(argv)

    # ── 載入 catalog（fail-closed：格式不合 exit 2）
    try:
        catalog = _load_catalog(Path(args.catalog))
    except CatalogLoadError as exc:
        print(f"CatalogLoadError: {exc}", file=sys.stderr)
        return 2

    # ── 載入逐字稿 JSON（fail-closed：格式不合 exit 2）
    try:
        raw = json.loads(Path(args.transcript).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"讀取逐字稿失敗：{exc}", file=sys.stderr)
        return 2

    try:
        turns = validate_structure(raw)
    except StructureError as exc:
        print(f"逐字稿結構不合法：{exc}", file=sys.stderr)
        return 2

    # ── 執行規則檢查
    violations = check_transcript(turns, catalog)

    if not violations:
        print(f"OK（{len(turns)} 輪，0 違規）")
        return 0

    for v in violations:
        print(json.dumps(v, ensure_ascii=False))
    return 1


if __name__ == "__main__":
    sys.exit(_main())
