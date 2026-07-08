"""測試共用：偵測 mmdc（mermaid-cli）是否可用。

白話導讀：好幾份測試都要真的呼叫 mmdc 去渲染 mermaid 圖，藉此確認語法沒錯；
但開發機或 CI 不一定裝了 mmdc（要另外 `npm install`）。這支模組把「有沒有
mmdc 可用」的偵測邏輯集中成一份，其餘測試檔一律 import 這裡的
mmdc_available()／needs_mmdc，不要各自複製一份判斷邏輯
（原本八份測試檔各自貼一份相同的偵測函式，現在收斂成這一份真相源）。

跟 src/jarvis/scripts/mmdlint.py 的 _find_mmdc_cmd() 是同一套偵測順序
（本地 node_modules/.bin 優先，其次系統 npx）。這裡沒有直接呼叫
_find_mmdc_cmd()，是因為那是給 CLI 用的介面：找不到 mmdc 會丟
RuntimeError，讓 CLI 把它轉成 exit code；測試要的只是單純的布林值，
介面不合就沒有硬套。兩邊的偵測邏輯若要調整，記得同步修改。
"""
from __future__ import annotations

import functools
import shutil
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
_IS_WINDOWS = sys.platform == "win32"
_LOCAL_MMDC = REPO_ROOT / "node_modules" / ".bin" / ("mmdc.cmd" if _IS_WINDOWS else "mmdc")


@functools.cache
def mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或系統 npx）。

    加 cache：skipif 條件在收集期（collection time）就會執行，這裡加
    cache 是為了同一場測試被多個測試檔各自呼叫時，只探測這一次。
    """
    if _LOCAL_MMDC.exists():
        return True
    return shutil.which("npx") is not None


# 真渲染測試共用的 skip 條件：mmdc 不可用就整條測試跳過。
needs_mmdc = pytest.mark.skipif(
    not mmdc_available(),
    reason=(
        "mmdc（mermaid-cli）未安裝。"
        " 請在 repo 根目錄執行：npm install（需要 @mermaid-js/mermaid-cli ^11）"
    ),
)
