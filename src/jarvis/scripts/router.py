"""決定性選圖路由器（C-03 映射層）。

映射層純函式：拿感知層吐出的結構化訊號（phase、axisMaturity、intentCategory），
照 router-rules.json 順序比對、命中即回，輸出一張主圖 ＋ 至多 2 張備案。
全程不碰 LLM、不碰隨機；同輸入必同輸出（決定性）。

不依賴 lib/catalog.py（平行元件 C-02）：catalog 直接 json 載入 + validate 自足處理。

CLI 用法：
    python src/jarvis/scripts/router.py --signal '<json>'
    python src/jarvis/scripts/router.py --signal-file <path>
    選配 --rules <path>   --catalog <path>

exit code：
    0  命中
    2  訊號不合法 / 規則表不合法
    3  無規則命中
"""
from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path
from typing import Any

# 確保直接執行時（python router.py）能找到 lib.schema
_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from lib.schema import SchemaValidationError, validate  # noqa: E402  (在 sys.path 操作之後)
from lib.asset_paths import find_assets_dir  # noqa: E402
from lib.error_copy import (  # noqa: E402  錯誤白話翻譯層（CLI 出口用；決策 2026-07-12）
    envelope,
    plain_schema_sentence,
    translate_json_decode_error,
)

# 預設資料路徑：資料自 T-04 起搬到 assets/，兩形態共用、不再各留副本。
# assets/ 的相對層數隨執行位置而異（monorepo 原始碼樹 vs. 佈署副本），
# 用 find_assets_dir 往上搜尋，不寫死層數。
_ASSETS_DIR = find_assets_dir(_SCRIPTS_DIR)
_DEFAULT_RULES_PATH = _ASSETS_DIR / "router-rules.json"
_DEFAULT_CATALOG_PATH = _ASSETS_DIR / "catalog.json"

# 合法 Phase 列舉（與 session.schema.json 同步，避免在這裡重新載入 schema）
_VALID_PHASES: frozenset[str] = frozenset(
    [
        "intent_open",
        "intent_clarify",
        "capability_split",
        "arch_design",
        "arch_drilldown",
        "ops",
    ]
)


# ---------------------------------------------------------------------------
# 例外類別
# ---------------------------------------------------------------------------


class RouterRuleError(Exception):
    """規則表結構不合法（id 不存在、alternatives 超限、phase 非法等）。

    任何一條規則不合法 → 整份規則表拒用（fail-closed）。
    """


class NoRouteError(Exception):
    """訊號合法、規則表合法，但沒有任何規則命中。"""


# ---------------------------------------------------------------------------
# 輔助函式
# ---------------------------------------------------------------------------


def _build_catalog_index(catalog: tuple[dict, ...]) -> dict[str, dict]:
    """把 catalog tuple 轉成 id → entry 的查詢字典。"""
    return {entry["id"]: entry for entry in catalog}


def _validate_rules(rules: list[dict], catalog_index: dict[str, dict]) -> None:
    """驗證整份規則表；任一條不合法就整份拒用，raise RouterRuleError。

    檢查項目：
    - when.phase 必須是合法 Phase 列舉值
    - primary 的 id 必須存在於 catalog
    - alternatives 每個 id 必須存在於 catalog，且數量 ≤ 2
    """
    for i, rule in enumerate(rules):
        when = rule.get("when", {})

        # 驗證 phase
        phase = when.get("phase")
        if phase not in _VALID_PHASES:
            raise RouterRuleError(
                f"規則 #{i}：when.phase {phase!r} 不是合法 Phase 值"
                f"（合法值：{sorted(_VALID_PHASES)}）"
            )

        # 驗證 primary
        primary = rule.get("primary")
        if primary not in catalog_index:
            raise RouterRuleError(
                f"規則 #{i}：primary id {primary!r} 不存在於 catalog"
            )

        # 驗證 alternatives
        alternatives = rule.get("alternatives", [])
        if len(alternatives) > 2:
            raise RouterRuleError(
                f"規則 #{i}：alternatives 超過 2 條（實際 {len(alternatives)} 條）"
            )
        for alt_id in alternatives:
            if alt_id not in catalog_index:
                raise RouterRuleError(
                    f"規則 #{i}：alternatives 中的 id {alt_id!r} 不存在於 catalog"
                )


def _rule_matches(signal: dict, when: dict) -> bool:
    """判斷單條規則的 when 條件是否與訊號匹配。

    比對邏輯（按順序）：
    1. phase 必須完全相等。
    2. intentCategory（選填）：若有，signal 的 intentCategory 必須在清單裡（命中其一即可）。
    3. maturityGate（選填）：所有門檻都要滿足——signal.axisMaturity[axis] >= gte。
    """
    # 1. phase 完全相等
    if signal["phase"] != when["phase"]:
        return False

    # 2. intentCategory（選填）
    intent_cats = when.get("intentCategory")
    if intent_cats is not None:
        if signal["intentCategory"] not in intent_cats:
            return False

    # 3. maturityGate（選填）——全部軸都要達標
    gates = when.get("maturityGate", [])
    axis_maturity: dict[str, float] = signal.get("axisMaturity", {})
    for gate in gates:
        axis: str = gate["axis"]
        gte: float = gate["gte"]
        if axis_maturity.get(axis, 0.0) < gte:
            return False

    return True


# ---------------------------------------------------------------------------
# 核心 API
# ---------------------------------------------------------------------------


def route(signal: dict, rules: list[dict], catalog: tuple[dict, ...]) -> dict:
    """決定性選圖純函式（映射層核心）。

    步驟：
    1. 用 session schema 驗證 signal（不合法 raise SchemaValidationError，fail-closed）。
    2. 建立 catalog id 索引，驗證規則表結構（不合法 raise RouterRuleError，fail-closed）。
    3. 依序比對規則，命中即回（first-match）。
    4. 無命中 raise NoRouteError。

    回傳（新物件，不可變原則）：
        {
            "primary":      CatalogEntry（deep copy）,
            "alternatives": [CatalogEntry, ...]（0–2 條，deep copy）
        }

    同一輸入必同輸出——不碰 LLM、不碰隨機。
    """
    # 步驟 1：驗證 signal（session schema 的必填欄位 = 路由器訊號三件套）
    validated_signal = validate(signal, "session")

    # 步驟 2：建立 catalog 索引並驗證規則
    catalog_index = _build_catalog_index(catalog)
    _validate_rules(rules, catalog_index)

    # 步驟 3：依序比對、first-match
    for rule in rules:
        if _rule_matches(validated_signal, rule["when"]):
            primary_id: str = rule["primary"]
            alt_ids: list[str] = rule.get("alternatives", [])
            return {
                "primary": copy.deepcopy(catalog_index[primary_id]),
                "alternatives": [copy.deepcopy(catalog_index[aid]) for aid in alt_ids],
            }

    # 步驟 4：無命中
    raise NoRouteError(
        f"無規則命中：phase={validated_signal['phase']!r}，"
        f"intentCategory={validated_signal['intentCategory']!r}"
    )


# ---------------------------------------------------------------------------
# 載入輔助（供 CLI 與外部呼叫）
# ---------------------------------------------------------------------------


def _read_json_file(p: Path, what: str) -> Any:
    """讀檔＋解析 JSON；失敗 raise RouterRuleError，訊息為白話兩行制信封。

    白話第一行一定含檔案路徑；英文原文降到「原文：」第二行當日誌
    （決策 2026-07-12-error-plain-language-layer；例外型別不變）。
    """
    try:
        text = p.read_text(encoding="utf-8")
    except OSError as exc:
        plain = f"讀不到{what}檔案 {p}（可能不存在、被鎖住或沒有權限）。"
        raise RouterRuleError(envelope(plain, str(exc))) from exc
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        plain = f"{what}檔案 {p} 的內容不是合法 JSON：{translate_json_decode_error(exc)}。"
        raise RouterRuleError(envelope(plain, str(exc))) from exc


def load_catalog_from_file(path: str | Path) -> tuple[dict, ...]:
    """從 JSON 檔載入並驗證圖目錄，回傳不可變 tuple（fail-closed）。

    驗證不過 raise RouterRuleError（包裝 SchemaValidationError，統一 caller 介面；
    訊息為白話兩行制信封，欄位路徑保留在白話行）。
    """
    raw: Any = _read_json_file(Path(path), "圖目錄（catalog）")
    try:
        validated: list[dict] = validate(raw, "catalog")
    except SchemaValidationError as exc:
        plain = plain_schema_sentence(str(exc), subject="圖目錄（catalog）")
        raise RouterRuleError(envelope(plain, str(exc))) from exc
    return tuple(validated)


def load_rules_from_file(path: str | Path) -> list[dict]:
    """從 JSON 檔載入規則表（結構驗證在 route() 呼叫時才做）。"""
    return _read_json_file(Path(path), "路由規則（rules）")


# ---------------------------------------------------------------------------
# CLI 進入點
# ---------------------------------------------------------------------------


def _main(argv: list[str] | None = None) -> int:
    # Windows 主控台預設 cp950，中文訊息需強制 UTF-8
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    # --help 的範例要「照抄就能跑」：路徑由本檔案的真實位置動態組出來——
    # 佈署副本（.claude/skills/jarvis/）會印自己的路徑，不會教人跑不存在的檔。
    self_path = Path(__file__).resolve()
    schema_path = self_path.parent.parent / "schemas" / "session.schema.json"
    parser = argparse.ArgumentParser(
        description="決定性選圖路由器 CLI（C-03）：把訊號（現在談到哪、想談什麼）換成該畫哪張圖",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "最小可用範例：\n"
            "  ① 先存一個訊號檔 signal.json，內容像這樣（三個欄位都必填）：\n"
            '     {"phase": "intent_open",\n'
            '      "intentCategory": "unclear",\n'
            '      "axisMaturity": {"problemAndAudience": 0.1, "userFlow": 0.1, "businessValue": 0.1}}\n'
            "  ② 再執行：\n"
            f'     python "{self_path}" --signal-file signal.json\n'
            "     （命中會印出主圖＋備案的 JSON；exit 0 命中、2 訊號不合法、3 無命中）\n"
            f"訊號欄位的完整定義（合法值清單）見 {schema_path}"
        ),
    )
    sig_group = parser.add_mutually_exclusive_group(required=True)
    sig_group.add_argument("--signal", metavar="JSON", help="訊號 JSON 字串")
    sig_group.add_argument("--signal-file", metavar="PATH", help="訊號 JSON 檔案路徑")
    parser.add_argument(
        "--rules",
        default=str(_DEFAULT_RULES_PATH),
        metavar="PATH",
        help="規則表 JSON 路徑（預設 assets/router-rules.json）",
    )
    parser.add_argument(
        "--catalog",
        default=str(_DEFAULT_CATALOG_PATH),
        metavar="PATH",
        help="圖目錄 JSON 路徑（預設 assets/catalog.json）",
    )
    args = parser.parse_args(argv)

    # 解析訊號（失敗走兩行制信封：第一行白話、第二行原文，決策 2026-07-12）
    if args.signal:
        try:
            signal: Any = json.loads(args.signal)
        except json.JSONDecodeError as exc:
            plain = f"訊號解析失敗：{translate_json_decode_error(exc)}。"
            print(envelope(plain, str(exc)), file=sys.stderr)
            return 2
    else:
        try:
            # utf-8-sig 相容 BOM（Windows PowerShell Out-File 預設產生 UTF-8 with BOM）
            signal = json.loads(Path(args.signal_file).read_text(encoding="utf-8-sig"))
        except OSError as exc:
            plain = f"訊號檔案讀取失敗：讀不到 {args.signal_file}（可能不存在、被鎖住或沒有權限）。"
            print(envelope(plain, str(exc)), file=sys.stderr)
            return 2
        except json.JSONDecodeError as exc:
            plain = f"訊號檔案讀取失敗：{translate_json_decode_error(exc)}。"
            print(envelope(plain, str(exc)), file=sys.stderr)
            return 2

    # 載入 catalog
    try:
        catalog = load_catalog_from_file(args.catalog)
    except RouterRuleError as exc:
        print(f"catalog 載入失敗: {exc}", file=sys.stderr)
        return 2

    # 載入 rules
    try:
        rules = load_rules_from_file(args.rules)
    except RouterRuleError as exc:
        print(f"rules 載入失敗: {exc}", file=sys.stderr)
        return 2

    # 執行路由
    try:
        result = route(signal, rules, catalog)
    except SchemaValidationError as exc:
        # jsonschema 的英文細節翻成白話（欄位路徑保留），原文降到第二行當日誌
        plain = plain_schema_sentence(str(exc), subject="這份訊號")
        print(envelope(plain, str(exc)), file=sys.stderr)
        return 2
    except RouterRuleError as exc:
        print(f"規則表不合法: {exc}", file=sys.stderr)
        return 2
    except NoRouteError as exc:
        print(f"無命中: {exc}", file=sys.stderr)
        return 3

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(_main())
