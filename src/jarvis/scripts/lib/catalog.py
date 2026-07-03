"""圖目錄查詢函式庫（C-02）。

提供兩個公開函式：
- load_catalog(path)：讀 catalog.json，逐筆過 schema 驗證，回傳不可變的 tuple。
- get_entry(catalog, entry_id)：查無 id 時 raise CatalogLookupError（fail-closed）。

直接執行此模組時（python lib/catalog.py）不做任何事；CLI 在 scripts/router.py 等。
"""
from __future__ import annotations

import copy
import json
import sys
from pathlib import Path
from typing import TYPE_CHECKING

# 讓模組在「直接執行（python scripts/lib/catalog.py）」與
# 「被測試 import（from lib.catalog import ...）」兩種情境都能找到 lib.schema。
try:
    from lib.schema import SchemaValidationError, validate
except ImportError:
    # 直接以腳本執行時，把 scripts/ 目錄加進 sys.path
    _scripts_dir = Path(__file__).resolve().parents[1]
    if str(_scripts_dir) not in sys.path:
        sys.path.insert(0, str(_scripts_dir))
    from lib.schema import SchemaValidationError, validate  # noqa: F811  # type: ignore[no-redef]


class CatalogLookupError(Exception):
    """查無指定 id 的圖目錄條目；fail-closed，不回 None。"""


def load_catalog(path: str | Path) -> tuple[dict, ...]:
    """讀取圖目錄 JSON 並驗證。

    流程：
    1. 讀取並解析 JSON 陣列。
    2. 對整個陣列呼叫 validate(obj, "catalog")——schema 會逐筆檢查。
    3. 回傳 deep-copy 後的不可變 tuple（validate 內部已 deep-copy）。

    失敗（IO 錯誤、JSON 解析錯誤、schema 違規）一律 raise SchemaValidationError。
    """
    path = Path(path)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SchemaValidationError(f"catalog 檔案讀取失敗 {path}: {exc}") from exc

    validated = validate(raw, "catalog")  # 失敗即 raise SchemaValidationError
    return tuple(validated)


def get_entry(catalog: tuple[dict, ...], entry_id: str) -> dict:
    """從已載入的 catalog 查詢單筆 CatalogEntry。

    查無 entry_id 時 raise CatalogLookupError（fail-closed，不回傳 None）。
    """
    for entry in catalog:
        if entry["id"] == entry_id:
            return copy.deepcopy(entry)  # 不可變原則：回傳副本，不讓呼叫端污染共用狀態
    raise CatalogLookupError(
        f"圖目錄中找不到 id={entry_id!r}；請確認 id 是否正確。"
    )
