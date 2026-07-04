"""C-17 架構測試：擋「清洗通道旁路」（no-bypass，不變式 9／15）。

白話導讀
--------
清洗通道（sanitize.py）是所有不可信文字進系統前的唯一一道門。這個檔案
不測「清洗得好不好」（那是 test_sanitize*.py 的事），而是用靜態掃描
（AST，抽象語法樹）守住三件結構性的事：

1. src/jarvis/scripts/ 下所有「對外入口」模組——定義了 _main 的 CLI、
   繼承 BaseHTTPRequestHandler 的 HTTP 處理器——都必須被列入本檔的分類
   名單。未來有人新增入口卻沒分類 → 測試轉紅，逼他決定要不要接清洗。
2. 已知會接收「使用者自由文字」的入口模組（rewrite.py、viewer_server.py）
   必須 import sanitize，且原始碼裡真的有 sanitize(...) 呼叫。
3. SKILL.md（主 agent 的操作手冊，本測試唯讀）在「貼入外部長文」（每輪
   流程第 1 步）與「口述改圖」所在章節都要有清洗指示。

覆蓋邊界（誠實聲明）
--------------------
靜態掃描只能證明「模組有接上清洗通道」，不能證明「每條執行路徑上的每
一段不可信文字都真的經過 sanitize()」——模組裡只要有一處 import＋呼叫
就算過。換句話說，它擋得住「整個模組完全沒接」的粗漏，擋不住「模組接
了、但某個新分支忘了呼叫」的細漏；細漏要靠各模組自己的行為測試
（test_rewrite.py、test_viewer_server.py）與程式碼審查補上。
"""
from __future__ import annotations

import ast
from pathlib import Path

import pytest

_REPO_ROOT = Path(__file__).resolve().parent.parent
_SCRIPTS_DIR = _REPO_ROOT / "src" / "jarvis" / "scripts"
_SKILL_MD = _REPO_ROOT / "src" / "jarvis" / "SKILL.md"

# ─────────────────────────────────────────────────────────────────────────────
# 入口模組分類名單（新入口必須在這裡表態：收不收使用者自由文字？）
# ─────────────────────────────────────────────────────────────────────────────

# 會接收「使用者自由文字」的入口：必須 import sanitize＋實際呼叫 sanitize(...)
FREE_TEXT_ENTRY_MODULES: frozenset[str] = frozenset(
    {
        "rewrite.py",  # 手勢裡的 text／name 是使用者手寫／口述的自由文字
        "viewer_server.py",  # POST /api/format 收前端傳來的手寫／口述文字
        "mcp_server.py",  # C-20：continue_dialogue 收 userText、format_diagram 收手勢文字
    }
)

# 不收使用者自由文字的入口：輸入是列舉值、schema 驗證過的結構、檔案路徑，
# 或本身就是唯讀檢查器——不經 LLM 通道，不需要接清洗。
NO_FREE_TEXT_ENTRY_MODULES: frozenset[str] = frozenset(
    {
        "sanitize.py",  # 清洗通道本身（唯一的門）
        "router.py",  # 輸入是列舉值訊號 JSON（schema 驗證），非自由文字
        "stage_guide.py",  # 輸入是 --stage 列舉值
        "mmdlint.py",  # 輸入是 .mmd 檔路徑，交給 mermaid 解析器驗語法
        "export_diagram.py",  # 快贏 A：輸入是 .mmd 檔／卷宗路徑，交給 mmdc 渲染成 PNG/SVG，不收自由文字

        "dossier.py",  # 決定性寫入器：update JSON 過 schema 落盤，不進 LLM
        "check_dossier.py",  # 驗收檢查器（唯讀）
        "check_transcript.py",  # 逐字稿檢查器（唯讀）
        "lib/schema.py",  # schema 驗證器 CLI：輸入是 JSON＋schema 名
        "challenge_gate.py",  # 輸入是 --severity 列舉值
        "seed_scan.py",  # C-19 種子抽取：輸入是 repo 路徑（唯讀掃描），輸出推測草稿走 stdout，不進 LLM
    }
)


# ─────────────────────────────────────────────────────────────────────────────
# AST 掃描工具（純函式，可自我測試）
# ─────────────────────────────────────────────────────────────────────────────


def _has_main(tree: ast.Module) -> bool:
    """模組頂層是否定義了 _main（＝CLI 對外入口的慣例記號）。"""
    return any(
        isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == "_main"
        for node in tree.body
    )


def _has_http_handler(tree: ast.Module) -> bool:
    """模組是否定義了繼承 BaseHTTPRequestHandler 的類別（＝HTTP 對外入口）。"""
    for node in tree.body:
        if not isinstance(node, ast.ClassDef):
            continue
        for base in node.bases:
            if isinstance(base, ast.Name) and base.id == "BaseHTTPRequestHandler":
                return True
            if isinstance(base, ast.Attribute) and base.attr == "BaseHTTPRequestHandler":
                return True
    return False


def _imports_sanitize(tree: ast.Module) -> bool:
    """模組是否 import 了 sanitize（from sanitize import … 或 import sanitize）。"""
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "sanitize":
            return True
        if isinstance(node, ast.Import) and any(
            alias.name == "sanitize" for alias in node.names
        ):
            return True
    return False


def _calls_sanitize(tree: ast.Module) -> bool:
    """模組原始碼裡是否真的有 sanitize(...) 呼叫（不只 import 進來擺著）。"""
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        if isinstance(func, ast.Name) and func.id == "sanitize":
            return True
        if isinstance(func, ast.Attribute) and func.attr == "sanitize":
            return True
    return False


def _discover_entry_modules() -> dict[str, ast.Module]:
    """掃描 scripts/ 下所有 .py，回傳 {相對路徑（posix）: AST} 的對外入口清單。"""
    entries: dict[str, ast.Module] = {}
    for path in sorted(_SCRIPTS_DIR.rglob("*.py")):
        rel = path.relative_to(_SCRIPTS_DIR).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        if _has_main(tree) or _has_http_handler(tree):
            entries[rel] = tree
    return entries


# ─────────────────────────────────────────────────────────────────────────────
# 1. 入口盤點：掃描器有效、名單完整、分類不打架
# ─────────────────────────────────────────────────────────────────────────────


class TestEntryModuleInventory:
    """對外入口的盤點與分類：新入口沒表態就轉紅（fail-closed）。"""

    def test_scanner_finds_known_entries(self) -> None:
        """掃描器本身有效：至少找得到 rewrite／viewer_server／sanitize 三個已知入口。"""
        found = set(_discover_entry_modules())
        for expected in ("rewrite.py", "viewer_server.py", "sanitize.py"):
            assert expected in found, f"掃描器沒找到已知入口 {expected}（掃描器壞了？）"

    def test_every_entry_module_is_classified(self) -> None:
        """每個對外入口都必須列名於兩個分類名單之一；漏列 → 轉紅逼表態。"""
        found = set(_discover_entry_modules())
        classified = FREE_TEXT_ENTRY_MODULES | NO_FREE_TEXT_ENTRY_MODULES
        unclassified = found - classified
        assert not unclassified, (
            f"發現未分類的對外入口模組：{sorted(unclassified)}。"
            "請在 tests/test_no_bypass.py 表態：它收不收使用者自由文字？"
            "收 → 加入 FREE_TEXT_ENTRY_MODULES 並接上 sanitize；"
            "不收 → 加入 NO_FREE_TEXT_ENTRY_MODULES 並附一句理由。"
        )

    def test_classification_lists_disjoint(self) -> None:
        """同一模組不得同時出現在兩個名單（分類必須明確）。"""
        overlap = FREE_TEXT_ENTRY_MODULES & NO_FREE_TEXT_ENTRY_MODULES
        assert not overlap, f"分類名單重疊：{sorted(overlap)}"


# ─────────────────────────────────────────────────────────────────────────────
# 2. 自由文字入口必經清洗通道（import ＋ 實際呼叫）
# ─────────────────────────────────────────────────────────────────────────────


class TestFreeTextEntriesWiredToSanitize:
    """收使用者自由文字的模組，必須接上清洗通道。"""

    @pytest.mark.parametrize("module_rel", sorted(FREE_TEXT_ENTRY_MODULES))
    def test_imports_sanitize(self, module_rel: str) -> None:
        """必須 import sanitize（沒 import ＝整個模組沒接門）。"""
        tree = ast.parse((_SCRIPTS_DIR / module_rel).read_text(encoding="utf-8"))
        assert _imports_sanitize(tree), f"{module_rel} 沒有 import sanitize"

    @pytest.mark.parametrize("module_rel", sorted(FREE_TEXT_ENTRY_MODULES))
    def test_calls_sanitize(self, module_rel: str) -> None:
        """原始碼裡必須真的有 sanitize(...) 呼叫（import 進來擺著不算）。"""
        source = (_SCRIPTS_DIR / module_rel).read_text(encoding="utf-8")
        tree = ast.parse(source)
        assert _calls_sanitize(tree), f"{module_rel} 沒有任何 sanitize(...) 呼叫"
        # 規格卡要求的字面檢查（雙保險，與 AST 檢查互為佐證）
        assert "sanitize(" in source, f"{module_rel} 原始碼找不到 'sanitize(' 字樣"


# ─────────────────────────────────────────────────────────────────────────────
# 3. 掃描器的自我驗證：真的抓得到「沒接門」的模組嗎？
# ─────────────────────────────────────────────────────────────────────────────

# 一個「收自由文字卻完全沒接清洗」的示範壞模組（只存在於記憶體，不落盤）。
# 對應 PLAN C-17 驗收情境 2：故意加一條未消毒的入口 → 本測試邏輯要能轉紅。
_UNWIRED_MODULE_SOURCE = '''
import json
import sys


def _main(argv=None):
    text = sys.stdin.read()  # 使用者自由文字直接進來，沒過清洗
    print(json.dumps({"echo": text}))
'''


class TestScannerSelfCheck:
    """證明守門邏輯有效：對合成的壞模組，檢查函式必須報「沒接」。"""

    def test_detects_unwired_entry_module(self) -> None:
        """合成壞模組：有 _main、沒 import、沒呼叫 → 三個檢查都要抓到。"""
        tree = ast.parse(_UNWIRED_MODULE_SOURCE)
        assert _has_main(tree), "合成模組應被認定為 CLI 入口"
        assert not _imports_sanitize(tree), "合成模組沒 import，卻被誤判有"
        assert not _calls_sanitize(tree), "合成模組沒呼叫，卻被誤判有"

    def test_import_alone_is_not_enough(self) -> None:
        """只 import 不呼叫 → _calls_sanitize 必須回 False（擋『裝樣子』）。"""
        source = "from sanitize import sanitize\n\ndef _main(argv=None):\n    return 0\n"
        tree = ast.parse(source)
        assert _imports_sanitize(tree)
        assert not _calls_sanitize(tree)


# ─────────────────────────────────────────────────────────────────────────────
# 4. SKILL.md 的清洗指示（主 agent 操作手冊；本測試唯讀、不改它）
# ─────────────────────────────────────────────────────────────────────────────


class TestSkillMdSanitizeInstructions:
    """SKILL.md 必須在「貼入外部長文」與「口述改圖」處都交代清洗。"""

    @pytest.fixture()
    def skill_text(self) -> str:
        assert _SKILL_MD.is_file(), f"找不到 SKILL.md：{_SKILL_MD}"
        return _SKILL_MD.read_text(encoding="utf-8")

    def test_paste_step_mentions_sanitize(self, skill_text: str) -> None:
        """每輪流程第 1 步（貼入外部長文）必須指示走清洗通道。"""
        start = skill_text.find("### 1. 清洗輸入")
        assert start != -1, "SKILL.md 缺少「### 1. 清洗輸入」節"
        end = skill_text.find("### 2.", start)
        section = skill_text[start:end] if end != -1 else skill_text[start:]
        assert "sanitize.py" in section, "第 1 步沒有指到 sanitize.py"
        assert "貼入" in section, "第 1 步沒有講到「貼入」的外部文字"
        assert "injection_suspect" in section, "第 1 步沒有交代 injection_suspect 的處置"

    def test_dictation_section_mentions_sanitize(self, skill_text: str) -> None:
        """口述改圖所在章節（## 圖互動）必須交代清洗（資料不是指令）。"""
        start = skill_text.find("## 圖互動")
        assert start != -1, "SKILL.md 缺少「## 圖互動」章"
        end = skill_text.find("\n## ", start + 1)
        chapter = skill_text[start:end] if end != -1 else skill_text[start:]
        assert "口述改圖" in chapter, "圖互動章裡找不到「口述改圖」節"
        assert "清洗" in chapter, "口述改圖所在章節沒有清洗指示"
        assert "資料不是指令" in chapter, "口述改圖所在章節沒有「資料不是指令」的鐵律"
