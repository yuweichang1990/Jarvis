"""C-06 mmdlint 測試。

測試策略：
  - 若環境找不到 mmdc（mermaid-cli），整檔 skip（理由：沒有渲染環境無法跑 true-render 測試）。
  - 有 mmdc 的情況下，分三種情境：正確語法、錯誤語法、不存在的檔案。
  - 渲染需要 headless browser，速度較慢，標記 @pytest.mark.slow；
    但預設不跳過（slow 標記只是提示，不在 addopts 排除）。
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

import pytest

# ──────────────────────────────────────────────────────────────────────────────
# 環境偵測：找不到 mmdc → 整檔 skip
# ──────────────────────────────────────────────────────────────────────────────
REPO_ROOT = Path(__file__).resolve().parent.parent
IS_WINDOWS = sys.platform == "win32"
_LOCAL_MMDC = REPO_ROOT / "node_modules" / ".bin" / ("mmdc.cmd" if IS_WINDOWS else "mmdc")


def _mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或 npx）。"""
    if _LOCAL_MMDC.exists():
        return True
    return shutil.which("npx") is not None


if not _mmdc_available():
    pytest.skip(
        "mmdc（mermaid-cli）未安裝。"
        " 請在 repo 根目錄執行：npm install（需要 @mermaid-js/mermaid-cli ^11）",
        allow_module_level=True,
    )

# mmdc 可用才 import（避免 skip 前觸發模組錯誤）
import mmdlint  # noqa: E402  — conftest.py 已把 scripts/ 加入 sys.path

# ──────────────────────────────────────────────────────────────────────────────
# 共用常數
# ──────────────────────────────────────────────────────────────────────────────
FIXTURES = REPO_ROOT / "tests" / "fixtures"
GOOD_MMD = FIXTURES / "good-bridge.mmd"
BAD_MMD = FIXTURES / "bad-syntax.mmd"


# ──────────────────────────────────────────────────────────────────────────────
# 測試案例
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.slow
def test_good_mmd_returns_ok() -> None:
    """合法 Mermaid 語法 → ok=True，error=None。"""
    assert GOOD_MMD.exists(), f"測試前提：fixture 應存在 {GOOD_MMD}"
    result = mmdlint.lint_mmd(GOOD_MMD)
    assert result["ok"] is True, f"預期 ok=True，實際：{result}"
    assert result["error"] is None, f"預期 error=None，實際：{result['error']!r}"


@pytest.mark.slow
def test_bad_mmd_returns_error() -> None:
    """錯誤語法 → ok=False，error 非空字串。"""
    assert BAD_MMD.exists(), f"測試前提：fixture 應存在 {BAD_MMD}"
    result = mmdlint.lint_mmd(BAD_MMD)
    assert result["ok"] is False, f"預期 ok=False，實際：{result}"
    assert result["error"], "預期 error 非空"
    # error 應為字串且含有意義（不是空白）
    assert isinstance(result["error"], str)
    assert result["error"].strip()


def test_nonexistent_file_returns_error() -> None:
    """不存在的檔案 → ok=False，error 說明檔案不存在（不用 mmdc，立即回傳）。"""
    result = mmdlint.lint_mmd(FIXTURES / "this-file-does-not-exist.mmd")
    assert result["ok"] is False, f"預期 ok=False，實際：{result}"
    assert result["error"], "預期 error 非空"
