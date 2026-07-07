"""共用 schema 驗證器（C-01）。

所有元件在讀寫邊界呼叫 validate()：LLM 產出、session.json、圖目錄、
StageGuide、手勢清單都先驗證再使用（spec/08 §8.8 三道關卡之一）。
驗證不過一律 raise SchemaValidationError（fail-closed），不回傳半套資料。

CLI 用法：
    python src/jarvis/scripts/lib/schema.py --check <file.json> --schema <name>
    通過 exit 0；不合法 exit 2（stderr 含 SchemaValidationError 與欄位路徑）。
"""
from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

_SCHEMA_DIR = Path(__file__).resolve().parents[2] / "schemas"
_KNOWN_SCHEMAS = ("session", "catalog", "stage-guide", "anchored-gesture", "card")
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


def _main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows 主控台預設 cp950，中文訊息需強制 UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="以指定 schema 驗證 JSON 檔")
    parser.add_argument("--check", required=True, help="要驗證的 JSON 檔路徑")
    parser.add_argument("--schema", required=True, choices=_KNOWN_SCHEMAS)
    args = parser.parse_args(argv)

    try:
        obj = json.loads(Path(args.check).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"SchemaValidationError: 讀取 {args.check} 失敗: {exc}", file=sys.stderr)
        return 2
    try:
        validate(obj, args.schema)
    except SchemaValidationError as exc:
        print(f"SchemaValidationError: {exc}", file=sys.stderr)
        return 2
    print(f"OK: {args.check} 符合 {args.schema} schema")
    return 0


if __name__ == "__main__":
    sys.exit(_main())
