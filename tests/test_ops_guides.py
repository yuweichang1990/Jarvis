"""C-18 維運／C4 下鑽圖組（八張）生成指引測試。

測試策略：
  - test_all_eight_guides_exist：八份指引檔案全數存在。
  - test_guide_has_all_five_sections：每份檔案含五個固定節（H1 + 四個 H2）。
  - test_title_matches_catalog：H1 標題中文名與 id 與 catalog.json 一字不差。
  - test_approx_note_matches_catalog：## 近似註記 節與 catalog.json approxNote 逐字相等；
      c4-code 是原生型別（catalog 無 approxNote），改驗「無——原生型別畫得準」字樣。
  - test_guides_dir_has_exactly_22_files：diagram-guides/ 總數恰 22（14 既有＋8 新）。
  - test_mermaid_blocks_pass_mmdlint（@pytest.mark.slow）：
      每份指引的 ```mermaid 骨架逐一過 mmdlint 真渲染。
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

# C-18 負責的八張圖：C4 下鑽四張（arch_drilldown）＋維運四張（ops）
GUIDE_IDS = [
    "c4-context",
    "c4-container",
    "c4-component",
    "c4-code",
    "deployment",
    "network",
    "ha",
    "scalability",
]

# c4-code 是原生型別（classDiagram），catalog 沒有 approxNote；
# 指引的近似註記節改用與其他原生圖一致的字樣。
NATIVE_NOTE = "無——原生型別畫得準"

# 固定四個 H2 節標題（加上 H1 共五節）
SECTION_H2_HEADERS = [
    "## 何時畫",
    "## 骨架範本",
    "## 填圖規則",
    "## 近似註記",
]

# diagram-guides/ 完成 C-18 後的總數：14 份既有（C-10 意圖半六張＋C-13 架構半八張）＋8 份新
EXPECTED_GUIDE_COUNT = 22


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


def _extract_approx_note_section(content: str) -> str:
    """抽出 ## 近似註記 節的內文（該標題之後到下一個 H2 或檔尾）。"""
    match = re.search(r"## 近似註記\n(.*?)(?=\n## |\Z)", content, re.DOTALL)
    return match.group(1).strip() if match else ""


def _mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或系統 npx）。"""
    is_windows = sys.platform == "win32"
    local_bin = "mmdc.cmd" if is_windows else "mmdc"
    local_mmdc = REPO_ROOT / "node_modules" / ".bin" / local_bin
    if local_mmdc.exists():
        return True
    return shutil.which("npx") is not None


# ──────────────────────────────────────────────────────────────────────────────
# Test 1: 八份指引檔案全數存在
# ──────────────────────────────────────────────────────────────────────────────


def test_all_eight_guides_exist() -> None:
    """八份生成指引（c4-context／c4-container／c4-component／c4-code／deployment／network／ha／scalability）全數存在。"""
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
# Test 4: 近似註記與 catalog.json approxNote 逐字相等（c4-code 除外驗 native 字樣）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", GUIDE_IDS)
def test_approx_note_matches_catalog(guide_id: str) -> None:
    """## 近似註記 節的內容必須與 catalog.json 該筆 approxNote 逐字相符。

    c4-code 例外：catalog 標它 fidelity=native、無 approxNote，
    指引的近似註記節須寫「無——原生型別畫得準」。
    """
    catalog = _load_catalog()
    entry = catalog[guide_id]

    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")
    note_section = _extract_approx_note_section(content)

    if guide_id == "c4-code":
        # 原生型別：catalog 不得有 approxNote，指引寫 native 字樣
        assert entry["fidelity"] == "native", (
            "c4-code 在 catalog.json 應為 fidelity=native"
        )
        assert "approxNote" not in entry, (
            "c4-code 是原生型別，catalog.json 不應有 approxNote"
        )
        assert note_section == NATIVE_NOTE, (
            f"c4-code: 近似註記節應恰為 {NATIVE_NOTE!r}（逐字相等，不得增刪），"
            f"實際：{note_section!r}"
        )
    else:
        expected_note = entry["approxNote"]
        assert note_section == expected_note, (
            f"{guide_id}: 近似註記與 catalog.json 不符（要求逐字相等，不得增刪）。\n"
            f"  catalog.json approxNote = {expected_note!r}\n"
            f"  實際節內容 = {note_section!r}"
        )


# ──────────────────────────────────────────────────────────────────────────────
# Test 5: diagram-guides/ 總數恰 22（14 既有＋8 新）
# ──────────────────────────────────────────────────────────────────────────────


def test_guides_dir_has_exactly_22_files() -> None:
    """diagram-guides/ 目錄的 .md 檔總數必須恰為 22（14 份既有＋C-18 的 8 份）。"""
    md_files = sorted(p.name for p in GUIDES_DIR.glob("*.md"))
    assert len(md_files) == EXPECTED_GUIDE_COUNT, (
        f"diagram-guides/ 應恰有 {EXPECTED_GUIDE_COUNT} 份 .md，"
        f"實際 {len(md_files)} 份：{md_files}"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 6 (slow): mermaid 骨架逐一過 mmdlint 真渲染
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.slow
@pytest.mark.parametrize("guide_id", GUIDE_IDS)
def test_mermaid_blocks_pass_mmdlint(guide_id: str) -> None:
    """每份指引的 ```mermaid 骨架必須能通過 mmdlint 真渲染（mmdc）。

    八份指引都必須至少有一個 mermaid 區塊，且全數通過。
    """
    if not _mmdc_available():
        pytest.skip("mmdc（mermaid-cli）未安裝；略過真渲染測試")

    from mmdlint import lint_mmd  # conftest.py 已把 scripts/ 加入 sys.path

    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")
    blocks = _extract_mermaid_blocks(content)

    assert len(blocks) > 0, (
        f"{guide_id}: 找不到任何 ```mermaid 區塊（八份指引皆必須有骨架範本）"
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
