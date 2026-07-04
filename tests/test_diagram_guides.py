"""C-10 意圖半六圖生成指引測試。

測試策略：
  - test_all_six_guides_exist：六份指引檔案全數存在。
  - test_guide_has_all_five_sections：每份檔案含五個固定節（H1 + 四個 H2）。
  - test_title_matches_catalog：H1 標題中文名與 id 與 catalog.json 一字不差。
  - test_approx_note_matches_catalog：## 近似註記 節內容與 catalog.json approxNote 逐字相等。
  - test_story_map_has_markdown_table：story-map 主呈現為 markdown 表格。
  - test_mermaid_blocks_pass_mmdlint（@pytest.mark.slow）：
      mermaid 區塊過 mmdlint 真渲染；story-map 無區塊時 skip。
"""
from __future__ import annotations

import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

import pytest

# ──────────────────────────────────────────────────────────────────────────────
# 常數
# ──────────────────────────────────────────────────────────────────────────────

REPO_ROOT = Path(__file__).resolve().parent.parent
GUIDES_DIR = REPO_ROOT / "src" / "jarvis" / "data" / "diagram-guides"
CATALOG_PATH = REPO_ROOT / "src" / "jarvis" / "data" / "catalog.json"

# C-10 負責的六張圖（P1 意圖半圖群）
GUIDE_IDS = [
    "journey",
    "impact-map",
    "use-case",
    "story-map",
    "value-stream",
    "capability-map",
]

# 固定四個 H2 節標題（加上 H1 共五節）
SECTION_H2_HEADERS = [
    "## 何時畫",
    "## 骨架範本",
    "## 填圖規則",
    "## 近似註記",
]


# ──────────────────────────────────────────────────────────────────────────────
# 輔助函式
# ──────────────────────────────────────────────────────────────────────────────


def _load_catalog() -> dict[str, dict]:
    """載入 catalog.json，以 id 為鍵回傳。"""
    with open(CATALOG_PATH, encoding="utf-8") as f:
        entries = json.load(f)
    return {e["id"]: e for e in entries}


def _extract_mermaid_blocks(content: str) -> list[str]:
    """從 markdown 抽出所有 ```mermaid ... ``` 區塊的原始內容（不含反引號圍欄）。"""
    pattern = re.compile(r"```mermaid\n(.*?)```", re.DOTALL)
    return [m.group(1).strip() for m in pattern.finditer(content)]


def _mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或系統 npx）。"""
    is_windows = sys.platform == "win32"
    local_bin = "mmdc.cmd" if is_windows else "mmdc"
    local_mmdc = REPO_ROOT / "node_modules" / ".bin" / local_bin
    if local_mmdc.exists():
        return True
    return shutil.which("npx") is not None


# ──────────────────────────────────────────────────────────────────────────────
# Test 1: 六份指引檔案全數存在
# ──────────────────────────────────────────────────────────────────────────────


def test_all_six_guides_exist() -> None:
    """六份生成指引檔案（journey / impact-map / use-case / story-map / value-stream / capability-map）全數存在。"""
    for gid in GUIDE_IDS:
        path = GUIDES_DIR / f"{gid}.md"
        assert path.exists(), f"指引檔案不存在：{path}"


# ──────────────────────────────────────────────────────────────────────────────
# Test 2: 每份檔案五節齊全
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", GUIDE_IDS)
def test_guide_has_all_five_sections(guide_id: str) -> None:
    """每份生成指引必須包含：H1 標題（節 1）＋四個固定 H2 節標題（節 2–5）。"""
    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")

    # 節 1：H1 標題（# 開頭）
    assert content.lstrip().startswith("# "), (
        f"{guide_id}: 第一節應為 H1 標題（# 開頭），實際開頭：{content[:40]!r}"
    )

    # 節 2–5：固定 H2 標題
    for header in SECTION_H2_HEADERS:
        assert header in content, (
            f"{guide_id}: 缺少節標題 {header!r}"
        )


# ──────────────────────────────────────────────────────────────────────────────
# Test 3: H1 標題中文名與 id 與 catalog.json 一字不差
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", GUIDE_IDS)
def test_title_matches_catalog(guide_id: str) -> None:
    """H1 標題格式必須為「# <中文名>（<id>）」，且中文名與 id 須與 catalog.json 一字不差。"""
    catalog = _load_catalog()
    entry = catalog[guide_id]
    expected_name = entry["name"]
    expected_title = f"# {expected_name}（{guide_id}）"

    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")
    first_line = content.lstrip().split("\n")[0].rstrip()

    assert first_line == expected_title, (
        f"{guide_id}: H1 標題不符。\n"
        f"  預期：{expected_title!r}\n"
        f"  實際：{first_line!r}"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 4: 近似註記與 catalog.json approxNote 逐字相等（程式比對）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", GUIDE_IDS)
def test_approx_note_matches_catalog(guide_id: str) -> None:
    """## 近似註記 節的內容必須包含 catalog.json 該筆 approxNote，一字不差。"""
    catalog = _load_catalog()
    entry = catalog[guide_id]
    expected_note = entry["approxNote"]

    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")

    assert expected_note in content, (
        f"{guide_id}: 近似註記與 catalog.json 不符。\n"
        f"  catalog.json approxNote = {expected_note!r}\n"
        f"  請確認 ## 近似註記 節包含上述文字（一字不差）"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 5: story-map 必須有 markdown 表格
# ──────────────────────────────────────────────────────────────────────────────


def test_story_map_has_markdown_table() -> None:
    """story-map 主呈現為表格，指引必須包含 markdown 表格（| 語法 + --- 分隔行）。"""
    content = (GUIDES_DIR / "story-map.md").read_text(encoding="utf-8")
    lines = content.splitlines()
    has_pipe_line = any("|" in line for line in lines)
    has_separator = any(re.match(r"\s*\|[-| :]+\|", line) for line in lines)
    assert has_pipe_line and has_separator, (
        "story-map 指引缺少 markdown 表格（需有含 | 的行與 --- 分隔行）"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 6 (slow): mermaid 區塊逐一過 mmdlint 真渲染
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.slow
@pytest.mark.parametrize("guide_id", GUIDE_IDS)
def test_mermaid_blocks_pass_mmdlint(guide_id: str) -> None:
    """每份指引的 ```mermaid 區塊必須能通過 mmdlint 真渲染（mmdc）。

    story-map 無 mermaid 區塊時自動 skip（表格主呈現）；
    其餘五份至少必須各有一個 mermaid 區塊且全數通過。
    """
    if not _mmdc_available():
        pytest.skip("mmdc（mermaid-cli）未安裝；略過真渲染測試")

    from mmdlint import lint_mmd  # conftest.py 已把 scripts/ 加入 sys.path

    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")
    blocks = _extract_mermaid_blocks(content)

    if guide_id == "story-map":
        if not blocks:
            pytest.skip("story-map 無 mermaid 區塊（允許；表格主呈現）")
    else:
        assert len(blocks) > 0, (
            f"{guide_id}: 找不到任何 ```mermaid 區塊（非 story-map 必須有）"
        )

    with tempfile.TemporaryDirectory() as tmp:
        for i, block in enumerate(blocks):
            mmd_path = Path(tmp) / f"{guide_id}-block{i}.mmd"
            mmd_path.write_text(block, encoding="utf-8")
            result = lint_mmd(mmd_path)
            assert result["ok"], (
                f"{guide_id} 第 {i + 1} 個 mermaid 區塊語法錯誤：{result['error']}\n"
                f"區塊內容：\n{block}"
            )
