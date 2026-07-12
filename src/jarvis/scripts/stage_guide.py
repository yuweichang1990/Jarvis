"""C-04 StageGuide 資料載入器。

提供兩個公開函式：
- load_stage_guide(stage_id, version, base_dir)：
    在 <base_dir>/<half>/<stage_id>/v*.json 跨兩個 half（intent／architecture）
    找到所有版本的 JSON，選最大版號（或指定版本）載入並通過 schema 驗證。
    找不到或版本不存在 → raise StageGuideNotFoundError（fail-closed）。

- fallback_question(guide)：
    回傳 guide["referenceQuestions"][0]，即 LLM 失敗時的保底問句。

CLI 用法：
    python src/jarvis/scripts/stage_guide.py --stage <stage_id> [--version vN] [--base-dir <dir>]
    找到 → stdout 輸出 guide JSON（utf-8）；找不到 → exit 2，stderr 有說明。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Optional

# ─── 把腳本目錄加進匯入路徑（CLI 直接執行時才需要） ───────────────────────────
_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from lib.schema import SchemaValidationError, validate  # noqa: E402
from lib.asset_paths import find_assets_dir  # noqa: E402
from lib.error_copy import (  # noqa: E402
    envelope,
    plain_schema_sentence,
    translate_json_decode_error,
)

# stage-guides 目錄：自 T-04 起搬到 assets/stage-guides/（兩形態共用，
# 不再各留副本）；assets/ 的相對層數隨執行位置而異（monorepo 原始碼樹
# vs. 佈署副本），用 find_assets_dir 往上搜尋，不寫死層數。
_DEFAULT_BASE_DIR = find_assets_dir(_SCRIPTS_DIR) / "stage-guides"

# 兩個 half，搜尋時都掃
_HALVES = ("intent", "architecture")


class StageGuideNotFoundError(Exception):
    """找不到或讀不了指定的 StageGuide（fail-closed）。

    白話兩行制信封（決策 2026-07-12-error-plain-language-layer）：
    - plain：可轉述給使用者的白話句（一定含關鍵路徑或 stage 名）。
    - raw：第三方英文原文（沒有原文時為 None），供 mcp_server 的 raw 通道
      或終端日誌用，不進對話。
    str(exc) 有原文時是兩行（白話行＋「原文：」行），沒有時只有白話一行。
    """

    def __init__(self, plain: str, raw: "str | None" = None) -> None:
        super().__init__(envelope(plain, raw) if raw else plain)
        self.plain = plain
        self.raw = raw


def _version_number(filename: str) -> int:
    """從 'v3.json' 之類的檔名取出版號整數（3），解析失敗回傳 -1。"""
    match = re.fullmatch(r"v(\d+)\.json", filename)
    return int(match.group(1)) if match else -1


def _resolve_base_dir(base_dir: "str | Path | None") -> Path:
    """把 base_dir 參數解析成 Path；None 時使用腳本旁邊的 stage-guides 目錄。"""
    if base_dir is None:
        return _DEFAULT_BASE_DIR
    return Path(base_dir).resolve()


def load_stage_guide(
    stage_id: str,
    version: Optional[str] = None,
    base_dir: "str | Path | None" = None,
) -> dict:
    """載入指定 stage 的 StageGuide 並通過 schema 驗證。

    參數
    ----
    stage_id : str
        例如 "intent_open"；不含 half 前綴。
    version : str | None
        例如 "v1"；None 時自動挑版號最大的。
    base_dir : str | Path | None
        stage-guides 的根目錄；None 時以腳本自身位置決定預設路徑
        （assets/stage-guides/），勿依賴 cwd。

    回傳
    ----
    dict
        通過 schema 驗證的 guide 物件（deep copy）。

    例外
    ----
    StageGuideNotFoundError
        stage 不存在，或指定版本不存在（fail-closed）。
    SchemaValidationError
        檔案存在但 JSON 不符 stage-guide schema。
    """
    resolved_base = _resolve_base_dir(base_dir)

    # 在兩個 half 下蒐集所有符合 stage_id 的版本檔案
    candidate_files: list[Path] = []
    for half in _HALVES:
        stage_dir = resolved_base / half / stage_id
        if stage_dir.is_dir():
            for f in stage_dir.iterdir():
                if f.is_file() and _version_number(f.name) >= 0:
                    candidate_files.append(f)

    if not candidate_files:
        raise StageGuideNotFoundError(
            f"查無 StageGuide：stage_id={stage_id!r}，"
            f"在 {resolved_base} 的 intent/ 與 architecture/ 目錄下均未找到。"
        )

    # 指定版本：直接找
    if version is not None:
        wanted_name = f"{version}.json"
        matched = [f for f in candidate_files if f.name == wanted_name]
        if not matched:
            available = sorted(f.name for f in candidate_files)
            raise StageGuideNotFoundError(
                f"StageGuide {stage_id!r} 不存在版本 {version!r}；"
                f"可用版本：{available}"
            )
        target_file = matched[0]
    else:
        # 預設：取版號最大的
        target_file = max(candidate_files, key=lambda f: _version_number(f.name))

    # 載入 JSON（錯誤翻成白話，英文原文降到 raw 欄位／「原文：」行）
    try:
        raw_text = target_file.read_text(encoding="utf-8")
    except OSError as exc:
        raise StageGuideNotFoundError(
            f"讀不到 StageGuide 檔案 {target_file}"
            "（可能不存在、被鎖住或沒有權限）。",
            raw=str(exc),
        ) from exc
    try:
        raw = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise StageGuideNotFoundError(
            f"StageGuide 檔案 {target_file} 的內容不是合法 JSON："
            f"{translate_json_decode_error(exc)}。",
            raw=str(exc),
        ) from exc

    # schema 驗證（fail-closed：不合格就拋例外）
    return validate(raw, "stage-guide")


def fallback_question(guide: dict) -> str:
    """回傳 guide 的第一條 referenceQuestions，即 LLM 失敗時的保底問句。

    參數
    ----
    guide : dict
        已通過 schema 驗證的 StageGuide 物件。

    回傳
    ----
    str
        referenceQuestions[0]。
    """
    return guide["referenceQuestions"][0]


# ─── CLI 進入點 ──────────────────────────────────────────────────────────────

def _main(argv: list[str] | None = None) -> int:
    """CLI 進入點；回傳 exit code。"""
    # Windows 主控台預設 cp950，確保中文訊息能正確輸出
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description="載入並輸出 StageGuide JSON",
    )
    parser.add_argument("--stage", required=True, help="StageGuide 的 stage_id，例如 intent_open")
    parser.add_argument("--version", default=None, help="指定版本，例如 v1；省略時取最新版")
    parser.add_argument("--base-dir", default=None, dest="base_dir", help="stage-guides 根目錄路徑")
    args = parser.parse_args(argv)

    try:
        guide = load_stage_guide(
            stage_id=args.stage,
            version=args.version,
            base_dir=args.base_dir,
        )
    except StageGuideNotFoundError as exc:
        print(f"StageGuideNotFoundError: {exc}", file=sys.stderr)
        return 2
    except SchemaValidationError as exc:
        # 兩行制信封：第一行白話（保留 $ 欄位路徑），第二行原文供除錯
        plain = plain_schema_sentence(str(exc), subject="StageGuide")
        print(envelope(plain, f"SchemaValidationError: {exc}"), file=sys.stderr)
        return 2

    print(json.dumps(guide, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(_main())
