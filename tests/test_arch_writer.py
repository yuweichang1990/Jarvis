"""tests/test_arch_writer.py — C-13 架構圖組＋architecture.md 結構化落盤（TDD）。

驗收情境（照 PLAN.md C-13 與規格卡說明）：
  1. 八份 P2 架構指引都存在，且五節齊全（H1 + 四個 H2）。
  2. 近似註記節寫明「無——原生型別畫得準」（八張全 native）。
  3. H1 標題格式與 catalog.json 中文名＋id 一字不差。
  4. c4-container / c4-context / c4-component / deployment 的指引不存在（P3 範圍守住）。
  5. architecture_md + 空 decisions/openChallenges → 兩節標題都在、佔位字樣正確。
  6. openChallenges（一 answered 一未） → 未回應節只列未答那條、已回應節含 userResponse。
  7. decisions 渲染格式：**title**：tradeoff。
  8. 壞 severity → 整筆拒絕、不落盤任何檔案。
  9. 重跑相同 update → 結果完全相同（冪等）。
  10. mermaid 骨架逐一過 mmdlint（@pytest.mark.slow）。
"""
from __future__ import annotations

import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
from dossier import DossierWriteError, write_dossier
from lib.schema import SchemaValidationError

# ──────────────────────────────────────────────────────────────────────────────
# 常數
# ──────────────────────────────────────────────────────────────────────────────

REPO_ROOT = Path(__file__).resolve().parent.parent
GUIDES_DIR = REPO_ROOT / "src" / "jarvis" / "data" / "diagram-guides"
CATALOG_PATH = REPO_ROOT / "src" / "jarvis" / "data" / "catalog.json"
FIXTURES = Path(__file__).resolve().parent / "fixtures"
CATALOG_MINI = FIXTURES / "dossier" / "catalog-mini.json"

# C-13 負責的八張 P2 架構圖指引
ARCH_GUIDE_IDS = [
    "high-level-arch",
    "sequence",
    "data-flow",
    "er",
    "state",
    "component",
    "dependency",
    "request-flow",
]

# P3 範圍的指引（這些不應存在於 diagram-guides/ 中）
P3_GUIDE_IDS = [
    "c4-container",
    "c4-context",
    "c4-component",
    "deployment",
]

# 固定四個 H2 節標題（加上 H1 共五節）
SECTION_H2_HEADERS = [
    "## 何時畫",
    "## 骨架範本",
    "## 填圖規則",
    "## 近似註記",
]

# 八張全 native，近似註記節統一文字
NATIVE_NOTE = "無——原生型別畫得準"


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


def _base_arch_update(arch_text: str = "## 架構說明\n\n測試用架構說明文字。") -> dict:
    """回傳一個最小的 DossierUpdate，只包含 architecture_md，不含 diagrams。"""
    return {"architecture_md": arch_text}


# ──────────────────────────────────────────────────────────────────────────────
# Test 1: 八份指引檔案全數存在
# ──────────────────────────────────────────────────────────────────────────────


def test_all_eight_arch_guides_exist() -> None:
    """八份 P2 架構指引檔案全數存在。"""
    for gid in ARCH_GUIDE_IDS:
        path = GUIDES_DIR / f"{gid}.md"
        assert path.exists(), f"P2 架構指引檔案不存在：{path}"


# ──────────────────────────────────────────────────────────────────────────────
# Test 2: 每份指引五節齊全（H1 + 四個 H2）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", ARCH_GUIDE_IDS)
def test_guide_has_all_five_sections(guide_id: str) -> None:
    """每份架構指引必須包含：H1 標題（節 1）＋四個固定 H2 節標題（節 2–5）。"""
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
# Test 3: 近似註記節寫明原生（"無——原生型別畫得準"）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", ARCH_GUIDE_IDS)
def test_native_approx_note(guide_id: str) -> None:
    """八張全 native 的 P2 架構指引，近似註記節應寫「無——原生型別畫得準」。"""
    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")
    assert NATIVE_NOTE in content, (
        f"{guide_id}: 近似註記節應含「{NATIVE_NOTE}」，但實際內容不含此文字。\n"
        f"（P2 八張架構圖全為 native，無需近似；請確認 ## 近似註記 節內容）"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 4: H1 標題中文名與 id 與 catalog.json 一字不差
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", ARCH_GUIDE_IDS)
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
# Test 5: P3 範圍的指引不存在（斷言缺席）
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("guide_id", P3_GUIDE_IDS)
def test_p3_guide_absent(guide_id: str) -> None:
    """c4-container / c4-context / c4-component / deployment 的指引不應在 P2 範圍內存在。

    這些是 P3 的圖，C-13 不負責；用斷言確保 diagram-guides/ 不會提前出現這些指引。
    """
    path = GUIDES_DIR / f"{guide_id}.md"
    assert not path.exists(), (
        f"P3 圖的指引不應在 C-13（P2）範圍內存在：{path}\n"
        f"（{guide_id} 是 P3 的圖，請移至正確的實作階段）"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 6: architecture_md + 空 decisions/openChallenges → 兩節都在、佔位字樣正確
# ──────────────────────────────────────────────────────────────────────────────


def test_architecture_md_with_empty_decisions_and_challenges(tmp_path: Path) -> None:
    """update 帶 architecture_md + 空 decisions/openChallenges → 兩節標題都在、佔位字樣正確。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n這是測試用架構說明。",
        "decisions": [],
        "openChallenges": [],
    }

    write_dossier(dossier_dir, update)

    arch_content = (dossier_dir / "architecture.md").read_text(encoding="utf-8")

    # 兩個節標題必須存在
    assert "## 決定與取捨" in arch_content, (
        "architecture.md 應含「## 決定與取捨」節（誠實佔位，即使沒有決定也要有標題）"
    )
    assert "## 未回應質詰" in arch_content, (
        "architecture.md 應含「## 未回應質詰」節（永遠存在，誠實佔位）"
    )

    # 空列表 → 佔位字樣
    assert "（尚無）" in arch_content, (
        "decisions 為空時，## 決定與取捨 節應有「（尚無）」佔位文字"
    )
    assert "（目前沒有）" in arch_content, (
        "openChallenges 為空時，## 未回應質詰 節應有「（目前沒有）」佔位文字"
    )

    # 已回應質詰節不應存在（沒有任何 answered=true）
    assert "## 已回應質詰" not in arch_content, (
        "沒有任何 answered=true 的質詰時，architecture.md 不應有「## 已回應質詰」節"
    )


def test_architecture_md_without_decisions_and_challenges(tmp_path: Path) -> None:
    """update 只帶 architecture_md、不帶 decisions/openChallenges → 兩節標題仍在。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n只有自由文字，沒有 decisions/openChallenges。",
    }

    write_dossier(dossier_dir, update)

    arch_content = (dossier_dir / "architecture.md").read_text(encoding="utf-8")

    # 兩個節標題必須存在（即使 update 完全沒給 decisions/openChallenges）
    assert "## 決定與取捨" in arch_content
    assert "## 未回應質詰" in arch_content
    assert "（尚無）" in arch_content
    assert "（目前沒有）" in arch_content


# ──────────────────────────────────────────────────────────────────────────────
# Test 7: openChallenges（一 answered 一未）→ 渲染正確分配
# ──────────────────────────────────────────────────────────────────────────────


def test_architecture_md_with_mixed_challenges(tmp_path: Path) -> None:
    """一條 answered=false、一條 answered=true 的 openChallenges 渲染正確。

    驗收：
    - 未回應節只列未回應那條（含 angle + severity 格式）
    - 已回應節存在且含 userResponse
    - 未回應節不得出現已回應的 angle
    """
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n混合質詰測試。",
        "openChallenges": [
            {
                "angle": "資料一致性挑戰",
                "severity": "high",
                "answered": False,
            },
            {
                "angle": "單點故障風險",
                "severity": "medium",
                "answered": True,
                "userResponse": "已決定使用主從複製解決",
            },
        ],
    }

    write_dossier(dossier_dir, update)

    arch_content = (dossier_dir / "architecture.md").read_text(encoding="utf-8")

    # 未回應節應含未答的 angle 與 severity
    assert "## 未回應質詰" in arch_content
    assert "資料一致性挑戰" in arch_content
    assert "嚴重度：high" in arch_content

    # 未回應節不得出現已回應的 angle
    # （用節分割後確認範圍）
    unanswered_section_start = arch_content.find("## 未回應質詰")
    answered_section_start = arch_content.find("## 已回應質詰")
    # 確保 "單點故障風險" 不在未回應節的範圍內
    if answered_section_start > 0:
        unanswered_section = arch_content[unanswered_section_start:answered_section_start]
    else:
        unanswered_section = arch_content[unanswered_section_start:]
    assert "單點故障風險" not in unanswered_section, (
        "已回應的質詰不應出現在「## 未回應質詰」節"
    )

    # 已回應節應存在且含 userResponse
    assert "## 已回應質詰" in arch_content
    assert "單點故障風險" in arch_content
    assert "已決定使用主從複製解決" in arch_content

    # 佔位文字不應出現（因為有未回應的質詰）
    assert "（目前沒有）" not in arch_content


# ──────────────────────────────────────────────────────────────────────────────
# Test 8: decisions 渲染格式
# ──────────────────────────────────────────────────────────────────────────────


def test_architecture_md_with_decisions(tmp_path: Path) -> None:
    """decisions 列表渲染為「**title**：tradeoff」格式，每條一行。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n決定渲染測試。",
        "decisions": [
            {
                "title": "採用微服務架構",
                "tradeoff": "靈活擴展但增加運維複雜度",
            },
            {
                "title": "使用關聯式資料庫",
                "tradeoff": "資料一致性好但水平擴展受限",
            },
        ],
    }

    write_dossier(dossier_dir, update)

    arch_content = (dossier_dir / "architecture.md").read_text(encoding="utf-8")

    assert "## 決定與取捨" in arch_content
    assert "**採用微服務架構**：靈活擴展但增加運維複雜度" in arch_content
    assert "**使用關聯式資料庫**：資料一致性好但水平擴展受限" in arch_content
    assert "（尚無）" not in arch_content, (
        "有 decisions 時不應有「（尚無）」佔位文字"
    )


# ──────────────────────────────────────────────────────────────────────────────
# Test 9: 壞 severity → 整筆拒絕、不落盤任何檔案
# ──────────────────────────────────────────────────────────────────────────────


def test_bad_severity_rejected(tmp_path: Path) -> None:
    """openChallenges 中有非法 severity 值 → 整筆拒絕，不落盤任何檔案。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n壞 severity 測試。",
        "openChallenges": [
            {
                "angle": "合法的質詰",
                "severity": "high",
                "answered": False,
            },
            {
                "angle": "非法 severity 質詰",
                "severity": "critical",  # 非法值，只允許 low|medium|high
                "answered": False,
            },
        ],
    }

    with pytest.raises((DossierWriteError, SchemaValidationError)):
        write_dossier(dossier_dir, update)

    # 確認沒有任何目錄或檔案被建立（fail-closed）
    assert not dossier_dir.exists(), (
        "壞 severity 被拒時不應建立卷宗目錄（fail-closed：整筆拒絕，不落盤半套）"
    )


def test_bad_decision_title_rejected(tmp_path: Path) -> None:
    """decisions 中有空字串 title → 整筆拒絕，不落盤。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n壞 decision title 測試。",
        "decisions": [
            {
                "title": "",  # 空字串，非法
                "tradeoff": "有效的 tradeoff",
            },
        ],
    }

    with pytest.raises((DossierWriteError, SchemaValidationError)):
        write_dossier(dossier_dir, update)

    assert not dossier_dir.exists(), "空 title 被拒時不應建立卷宗目錄"


def test_bad_decision_missing_tradeoff_rejected(tmp_path: Path) -> None:
    """decisions 中缺少 tradeoff → 整筆拒絕。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明",
        "decisions": [
            {
                "title": "有效的 title",
                # tradeoff 刻意缺失
            },
        ],
    }

    with pytest.raises((DossierWriteError, SchemaValidationError)):
        write_dossier(dossier_dir, update)

    assert not dossier_dir.exists(), "缺少 tradeoff 被拒時不應建立卷宗目錄"


# ──────────────────────────────────────────────────────────────────────────────
# Test 10: 重跑相同 update → 結果完全相同（冪等）
# ──────────────────────────────────────────────────────────────────────────────


def test_architecture_md_idempotent(tmp_path: Path) -> None:
    """重跑相同的 architecture_md update，所有檔案內容應完全相同（冪等）。"""
    dossier_dir = tmp_path / "dossier"
    update = {
        "architecture_md": "## 架構說明\n\n冪等測試。",
        "decisions": [
            {"title": "採用事件驅動", "tradeoff": "解耦但增加除錯難度"},
        ],
        "openChallenges": [
            {"angle": "如何處理分散式交易", "severity": "high", "answered": False},
            {"angle": "快取失效策略", "severity": "medium", "answered": True, "userResponse": "使用 TTL + 主動失效"},
        ],
    }

    # 第一次寫入
    write_dossier(dossier_dir, update)

    # 記錄第一次寫入後的所有檔案內容
    files_first: dict[str, bytes] = {}
    for f in sorted(dossier_dir.rglob("*")):
        if f.is_file():
            rel = f.relative_to(dossier_dir).as_posix()
            files_first[rel] = f.read_bytes()

    # 第二次寫入（相同 update）
    write_dossier(dossier_dir, update)

    # 驗證所有檔案內容完全一致
    for f in sorted(dossier_dir.rglob("*")):
        if f.is_file():
            rel = f.relative_to(dossier_dir).as_posix()
            assert rel in files_first, f"{rel} 是重跑後新增的檔案（不應新增）"
            assert f.read_bytes() == files_first[rel], (
                f"{rel} 在重跑後內容改變（應冪等）"
            )


# ──────────────────────────────────────────────────────────────────────────────
# Test 11: 自由文字保留在 architecture.md 最前
# ──────────────────────────────────────────────────────────────────────────────


def test_architecture_md_free_text_preserved(tmp_path: Path) -> None:
    """architecture_md 的自由文字應保留在 architecture.md 最前面，在兩節之前。"""
    dossier_dir = tmp_path / "dossier"
    free_text = "## 架構設計\n\n這是自由文字段落，應出現在兩個固定節之前。"
    update = {
        "architecture_md": free_text,
        "decisions": [],
        "openChallenges": [],
    }

    write_dossier(dossier_dir, update)

    arch_content = (dossier_dir / "architecture.md").read_text(encoding="utf-8")

    # 自由文字位置比兩節更早
    free_pos = arch_content.find("這是自由文字段落")
    dec_pos = arch_content.find("## 決定與取捨")
    unchall_pos = arch_content.find("## 未回應質詰")

    assert free_pos >= 0, "自由文字應出現在 architecture.md 中"
    assert free_pos < dec_pos, "自由文字應在「## 決定與取捨」之前"
    assert free_pos < unchall_pos, "自由文字應在「## 未回應質詰」之前"


# ──────────────────────────────────────────────────────────────────────────────
# Test 12 (slow): mermaid 骨架逐一過 mmdlint 真渲染
# ──────────────────────────────────────────────────────────────────────────────


@pytest.mark.slow
@pytest.mark.parametrize("guide_id", ARCH_GUIDE_IDS)
def test_mermaid_blocks_pass_mmdlint(guide_id: str) -> None:
    """每份 P2 架構指引的 ```mermaid 區塊必須能通過 mmdlint 真渲染（mmdc）。

    八份指引都應至少有一個 mermaid 區塊且全數通過。
    """
    if not _mmdc_available():
        pytest.skip("mmdc（mermaid-cli）未安裝；略過真渲染測試")

    from mmdlint import lint_mmd  # conftest.py 已把 scripts/ 加入 sys.path

    content = (GUIDES_DIR / f"{guide_id}.md").read_text(encoding="utf-8")
    blocks = _extract_mermaid_blocks(content)

    assert len(blocks) > 0, (
        f"{guide_id}: 找不到任何 ```mermaid 區塊（P2 架構圖指引必須包含骨架範本）"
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
