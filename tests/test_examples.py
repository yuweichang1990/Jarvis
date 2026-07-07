"""examples/expense-app 範例卷宗防腐測試。

白話導讀：examples/ 是入庫的門面——新讀者第一眼看到的完整卷宗範例。
範例最怕「悄悄腐爛」：管線改了、範例沒跟上，讀者照著跑就撞牆。
本檔用最輕量的方式守住三件事：

  1. 圖是好的：所有 .mmd 過 mmdlint 真渲染（@pytest.mark.slow，CI 可 -m "not slow" 跳過）。
  2. 狀態是合法的：.design/session.json 過 session schema。
  3. 索引是在的：卷宗 README.md 存在且列出每一張圖。

外加兩條便宜的門面檢查：價值卡誠實標「假設」／「待釐清」沒有消失、
匯出的 PNG 存在且單檔 < 300KB（別讓 clone 變肥）。
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

# ──────────────────────────────────────────────────────────────────────────────
# 常數
# ──────────────────────────────────────────────────────────────────────────────

REPO_ROOT = Path(__file__).resolve().parent.parent
EXAMPLE_DIR = REPO_ROOT / "examples" / "expense-app"
DIAGRAMS_DIR = EXAMPLE_DIR / "diagrams"

# 範例卷宗應有的三張圖（檔名照 catalog id；00- 前綴是橋接圖的落盤慣例）
EXPECTED_MMD_NAMES = ["00-bridge.mmd", "er.mmd", "high-level-arch.mmd"]

# 匯出的 PNG（給要貼簡報的人）與單檔大小上限
EXPECTED_PNG_NAMES = ["00-bridge.png", "high-level-arch.png"]
_PNG_MAX_BYTES = 300 * 1024


def _mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或系統 npx）。"""
    is_windows = sys.platform == "win32"
    local_bin = "mmdc.cmd" if is_windows else "mmdc"
    local_mmdc = REPO_ROOT / "node_modules" / ".bin" / local_bin
    if local_mmdc.exists():
        return True
    return shutil.which("npx") is not None


# ──────────────────────────────────────────────────────────────────────────────
# Test 1: 卷宗骨架齊全（文件、索引、原始 update、.design/）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "rel_path",
    [
        "intent.md",
        "architecture.md",
        "README.md",
        "update.json",
        ".design/session.json",
        ".design/diagrams.json",
    ],
)
def test_example_dossier_file_exists(rel_path: str) -> None:
    """範例卷宗的每個門面檔案都必須存在（缺一個就是範例壞了）。"""
    path = EXAMPLE_DIR / rel_path
    assert path.exists(), f"範例卷宗缺檔案：{path}（examples 是入庫門面，不能缺角）"


# ──────────────────────────────────────────────────────────────────────────────
# Test 2: 三張圖不多不少（防止圖被改名、刪除後範例文件對不上）
# ──────────────────────────────────────────────────────────────────────────────


def test_expected_diagrams_present() -> None:
    """diagrams/ 下的 .mmd 必須恰好是預期的三張（橋接圖／ER 圖／架構總覽）。"""
    actual = sorted(p.name for p in DIAGRAMS_DIR.glob("*.mmd"))
    assert actual == EXPECTED_MMD_NAMES, (
        f"範例卷宗的圖與預期不符。\n"
        f"  預期：{EXPECTED_MMD_NAMES}\n"
        f"  實際：{actual}"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 3: 卷宗 README 索引存在且列出每一張圖
# ──────────────────────────────────────────────────────────────────────────────


def test_readme_index_lists_all_diagrams() -> None:
    """管線生成的卷宗 README.md 必須把三張圖都列進索引（讀者靠它找圖）。"""
    readme_text = (EXAMPLE_DIR / "README.md").read_text(encoding="utf-8")
    for mmd_name in EXPECTED_MMD_NAMES:
        assert f"diagrams/{mmd_name}" in readme_text, (
            f"卷宗 README.md 索引缺了 diagrams/{mmd_name}；"
            f"請用 dossier.py write 重新生成（索引是管線自動長的，別手改）"
        )


# ──────────────────────────────────────────────────────────────────────────────
# Test 4: session.json 過 schema（fail-closed 的狀態檔不能腐爛）
# ──────────────────────────────────────────────────────────────────────────────


def test_session_json_passes_schema() -> None:
    """.design/session.json 必須通過 session schema 驗證（跟管線同一套關卡）。"""
    from lib.schema import validate  # conftest.py 已把 scripts/ 加入 sys.path

    session_path = EXAMPLE_DIR / ".design" / "session.json"
    session = json.loads(session_path.read_text(encoding="utf-8"))
    validate(session, "session")  # 不合法 → raise SchemaValidationError → 測試失敗


# ──────────────────────────────────────────────────────────────────────────────
# Test 5: 誠實標註沒有消失（價值卡標「假設」、沒問清的標「待釐清」）
# ──────────────────────────────────────────────────────────────────────────────


def test_intent_md_keeps_honest_markers() -> None:
    """intent.md 必須保留「（狀態：假設）」與「待釐清」——這是產品的核心姿態。"""
    intent_text = (EXAMPLE_DIR / "intent.md").read_text(encoding="utf-8")
    assert "（狀態：假設）" in intent_text, (
        "intent.md 找不到「（狀態：假設）」——價值卡的誠實標註不見了"
    )
    assert "待釐清" in intent_text, (
        "intent.md 找不到「待釐清」——沒問清的欄位標註不見了"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 6: 匯出的 PNG 存在且不肥大（門面圖片要能直接帶走，也別拖累 clone）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("png_name", EXPECTED_PNG_NAMES)
def test_exported_png_present_and_small(png_name: str) -> None:
    """匯出的 PNG 必須存在、非空、且單檔 < 300KB。"""
    png_path = DIAGRAMS_DIR / png_name
    assert png_path.exists(), f"匯出圖片不存在：{png_path}"
    size = png_path.stat().st_size
    assert 0 < size < _PNG_MAX_BYTES, (
        f"{png_name} 大小 {size} bytes 超出範圍（需 >0 且 <{_PNG_MAX_BYTES}）；"
        f"太大請用較低的 --scale 重新匯出"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 7 (slow): 所有 .mmd 過 mmdlint 真渲染
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.slow
@pytest.mark.parametrize("mmd_name", EXPECTED_MMD_NAMES)
def test_example_mmd_passes_mmdlint(mmd_name: str) -> None:
    """範例卷宗的每張 .mmd 必須通過 mmdlint 真渲染（mmdc）——不留壞圖給讀者。"""
    if not _mmdc_available():
        pytest.skip("mmdc（mermaid-cli）未安裝；略過真渲染測試")

    from mmdlint import lint_mmd  # conftest.py 已把 scripts/ 加入 sys.path

    result = lint_mmd(DIAGRAMS_DIR / mmd_name)
    assert result["ok"], f"{mmd_name} 語法錯誤：{result['error']}"
