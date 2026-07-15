"""共用 schema 驗證器（C-01）。

所有元件在讀寫邊界呼叫 validate()：LLM 產出、session.json、圖目錄、
StageGuide、手勢清單都先驗證再使用（spec/08 §8.8 三道關卡之一）。
驗證不過一律 raise SchemaValidationError（fail-closed），不回傳半套資料。

CLI 用法：
    python src/jarvis/scripts/lib/schema.py --check <file.json> --schema <name>
    通過 exit 0；不合法 exit 2。stderr 走兩行制信封（決策 2026-07-12
    error-plain-language-layer）：第一行白話句（含欄位路徑，可轉述給使用者），
    第二行「原文：…」（含 SchemaValidationError 英文細節，留在終端當日誌）。
    validate() 本體 raise 的訊息與各呼叫端行為不變，只翻 CLI 出口。
"""
from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

# 讓模組在「直接執行（python scripts/lib/schema.py）」與「被當套件匯入
# （from lib.schema import ...，scripts/ 已在 sys.path）」兩種情境都能
# 找到 lib.asset_paths（與 lib/catalog.py 對 lib.schema 的作法同一套）。
try:
    from lib.asset_paths import find_assets_dir
except ImportError:
    _scripts_dir = Path(__file__).resolve().parents[1]
    if str(_scripts_dir) not in sys.path:
        sys.path.insert(0, str(_scripts_dir))
    from lib.asset_paths import find_assets_dir  # noqa: F811  # type: ignore[no-redef]

# 兩形態共用資產搬遷後（T-04）：session／catalog／stage-guide／card 四份
# schema 住進 assets/schemas/。assets/ 的位置隨執行位置而異（monorepo 原始碼樹
# vs. scripts/install-skill.* 產生的佈署副本），用 find_assets_dir 往上搜尋，
# 不寫死層數。anchored-gesture 隨反寫引擎於 T-31 退役移除，不再是合法 schema 名。
_SCHEMA_DIR = find_assets_dir(Path(__file__).resolve().parent) / "schemas"
_KNOWN_SCHEMAS = ("session", "catalog", "stage-guide", "card")
_cache: dict[str, Draft202012Validator] = {}


class SchemaValidationError(Exception):
    """資料不符 schema；訊息含 schema 名與出錯欄位的 JSON 路徑。"""


def _json_path(parts: Any) -> str:
    out = "$"
    for p in parts:
        out += f"[{p}]" if isinstance(p, int) else f".{p}"
    return out


def _validator(schema_name: str) -> Draft202012Validator:
    if schema_name not in _KNOWN_SCHEMAS:
        raise SchemaValidationError(
            f"未知的 schema 名稱 {schema_name!r}；可用：{', '.join(_KNOWN_SCHEMAS)}"
        )
    if schema_name not in _cache:
        schema_file = _SCHEMA_DIR / f"{schema_name}.schema.json"
        try:
            schema = json.loads(schema_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise SchemaValidationError(f"schema 檔載入失敗 {schema_file}: {exc}") from exc
        Draft202012Validator.check_schema(schema)
        _cache[schema_name] = Draft202012Validator(schema)
    return _cache[schema_name]


# 錯誤逐條列出的上限：超過就只列前 10 條，並註明還剩幾條沒列
_MAX_LISTED_ERRORS = 10


def _format_errors(schema_name: str, errors: list[Any]) -> str:
    """把驗證錯誤排成「第一條在最前＋逐條列出」的多行訊息。

    白話：以前只講「第一條錯＋總共幾條」，錯很多時得修一條跑一次很折磨。
    現在一次把每條錯都列出來（每條含 JSON 路徑，最多 10 條，超過註明），
    一趟就能全修完。第一行保持「schema 名: 路徑: 訊息」的舊格式，
    既有依欄位名找錯的測試與呼叫端不受影響。
    """
    first = errors[0]
    header = (
        f"{schema_name}: {_json_path(first.absolute_path)}: {first.message}"
        f"（共 {len(errors)} 條錯誤）"
    )
    if len(errors) == 1:
        return header
    shown = errors[:_MAX_LISTED_ERRORS]
    lines = [
        f"  {i}. {_json_path(e.absolute_path)}: {e.message}"
        for i, e in enumerate(shown, start=1)
    ]
    if len(errors) > len(shown):
        lines.append(f"  …另有 {len(errors) - len(shown)} 條錯誤未列出")
    return "\n".join([header, "全部錯誤如下：", *lines])


def validate(obj: Any, schema_name: str) -> Any:
    """驗證通過回傳 obj 的 deep copy（不可變原則：呼叫端拿到的與原件解耦）。

    失敗 raise SchemaValidationError；訊息第一行是第一條錯（含欄位路徑與
    錯誤總數），其後逐條列出每一條錯（各含 JSON 路徑，最多 10 條）。
    """
    errors = sorted(
        _validator(schema_name).iter_errors(obj),
        key=lambda e: (len(list(e.absolute_path)), str(list(e.absolute_path))),
    )
    if errors:
        raise SchemaValidationError(_format_errors(schema_name, errors))
    return copy.deepcopy(obj)


def _fail(plain: str, raw: str) -> int:
    """CLI 失敗出口：stderr 印兩行制信封（第一行白話、第二行原文），回 exit 2。"""
    from lib.error_copy import envelope  # CLI 專用，不讓 validate() 呼叫端多揹依賴

    print(envelope(plain, raw), file=sys.stderr)
    return 2


def _main(argv: list[str] | None = None) -> int:
    from lib.error_copy import translate_json_decode_error, translate_validation_error

    for stream in (sys.stdout, sys.stderr):  # Windows 主控台預設 cp950，中文訊息需強制 UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="以指定 schema 驗證 JSON 檔")
    parser.add_argument("--check", required=True, help="要驗證的 JSON 檔路徑")
    parser.add_argument("--schema", required=True, choices=_KNOWN_SCHEMAS)
    args = parser.parse_args(argv)

    try:
        text = Path(args.check).read_text(encoding="utf-8")
    except OSError as exc:
        plain = f"讀不到檔案 {args.check}（可能不存在、被鎖住或沒有權限）。"
        return _fail(plain, str(exc))
    try:
        obj = json.loads(text)
    except json.JSONDecodeError as exc:
        plain = f"{args.check} 的內容不是合法的 JSON，{translate_json_decode_error(exc)}。"
        return _fail(plain, str(exc))

    # 與 validate() 同一套驗證器與排序，只是在 CLI 出口拿到逐條錯誤物件，
    # 才能鎖分類鍵翻白話；validate() 本體與其訊息一字不動。
    try:
        errors = sorted(
            _validator(args.schema).iter_errors(obj),
            key=lambda e: (len(list(e.absolute_path)), str(list(e.absolute_path))),
        )
    except SchemaValidationError as exc:  # schema 檔本身載入失敗
        # 例外訊息夾著英文原文，不能直接當白話；改用已知的檔案路徑組白話句，
        # 原始訊息整段降到「原文：」行（與其他失敗出口同一套信封）。
        schema_file = _SCHEMA_DIR / f"{args.schema}.schema.json"
        plain = f"讀不到 schema 定義檔 {schema_file}（可能不存在、被鎖住或內容不是合法 JSON）。"
        return _fail(plain, f"SchemaValidationError: {exc}")
    if errors:
        plain = translate_validation_error(errors[0])
        if len(errors) > 1:
            plain += f"（共 {len(errors)} 個問題，其餘見原文）"
        raw = f"SchemaValidationError: {_format_errors(args.schema, errors)}"
        return _fail(plain, raw)
    print(f"OK: {args.check} 符合 {args.schema} schema")
    return 0


if __name__ == "__main__":
    sys.exit(_main())
