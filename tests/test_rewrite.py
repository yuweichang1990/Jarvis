"""C-16 format 反寫模組測試（rewrite）。

白話：這支測試證明「在圖上的四種手勢（連線／改字／圈選／劃掉）」會被
確定性地翻成正確的 Mermaid 編輯——不靠 LLM，同一份手勢每次都改出同一張圖。
低信心（confidence < 0.6）時只回一句確認問句、完全不動原圖。

測試策略：
  - 純邏輯測試（快）：驗四種手勢的改寫結果、歧義先問、非 flowchart 拒絕、
    邊 target 格式錯拒絕、schema 不合拒絕、text 走清洗。
  - CLI 測試（快）：--gestures 吃 JSON 字串與 @檔案；不合法 exit 2。
  - mmdlint 真渲染測試（慢，@pytest.mark.slow）：所有產出的 new_mmd 都能被
    Mermaid 畫出來（若環境無 mmdc 則整批 skip）。
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加入 sys.path
import rewrite
from rewrite import RewriteError, UnsupportedDiagramError, rewrite_mmd

from lib.schema import SchemaValidationError

# ──────────────────────────────────────────────────────────────────────────────
# 共用常數與工具
# ──────────────────────────────────────────────────────────────────────────────
REPO_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = REPO_ROOT / "tests" / "fixtures" / "rewrite"
BASIC_MMD = (FIXTURES / "flow-basic.mmd").read_text(encoding="utf-8")
INLINE_MMD = (FIXTURES / "flow-inline.mmd").read_text(encoding="utf-8")
NON_FLOW_MMD = (FIXTURES / "non-flowchart.mmd").read_text(encoding="utf-8")

REWRITE_PY = REPO_ROOT / "src" / "jarvis" / "scripts" / "rewrite.py"

IS_WINDOWS = sys.platform == "win32"
_LOCAL_MMDC = REPO_ROOT / "node_modules" / ".bin" / ("mmdc.cmd" if IS_WINDOWS else "mmdc")


def _mmdc_available() -> bool:
    return _LOCAL_MMDC.exists() or shutil.which("npx") is not None


def _edge_count(mmd: str) -> int:
    """數這張圖有幾條邊（本測試 fixture 全用 --> 連接）。"""
    return mmd.count("-->")


def _subgraph_block(mmd: str) -> str:
    """取出第一個 subgraph ... end 之間的文字（含頭尾關鍵字）。"""
    start = mmd.index("subgraph")
    end = mmd.index("end", start)
    return mmd[start:end]


# ──────────────────────────────────────────────────────────────────────────────
# connect：加一條邊
# ──────────────────────────────────────────────────────────────────────────────
def test_connect_adds_exactly_one_edge() -> None:
    gestures = [{"kind": "connect", "from": "A", "to": "C", "confidence": 1.0}]
    result = rewrite_mmd(BASIC_MMD, gestures)
    assert "new_mmd" in result and "question" not in result
    new = result["new_mmd"]
    assert _edge_count(new) == _edge_count(BASIC_MMD) + 1
    assert "A --> C" in new


def test_connect_with_text_adds_labelled_edge() -> None:
    gestures = [
        {"kind": "connect", "from": "A", "to": "C", "text": "借用", "confidence": 1.0}
    ]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert 'A -->|"借用"| C' in new


def test_connect_between_inline_defined_nodes() -> None:
    """節點是在邊上就地定義（bridge 圖常見）也能連。"""
    gestures = [
        {"kind": "connect", "from": "Goal", "to": "Scenario", "confidence": 1.0}
    ]
    new = rewrite_mmd(INLINE_MMD, gestures)["new_mmd"]
    assert "Goal --> Scenario" in new
    # 原本的行內定義與標籤不該被弄丟
    assert "目標：鄰里合作" in new
    assert "場景：鄰居借工具" in new


# ──────────────────────────────────────────────────────────────────────────────
# group：建 subgraph 並把成員歸入
# ──────────────────────────────────────────────────────────────────────────────
def test_group_creates_subgraph_with_members_inside() -> None:
    gestures = [
        {
            "kind": "group",
            "members": ["A", "B"],
            "name": "信任模組",
            "confidence": 1.0,
        }
    ]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert "subgraph" in new
    assert "信任模組" in new
    block = _subgraph_block(new)
    assert "應用程式" in block  # 成員 A 的定義在 subgraph 內
    assert "媒合" in block      # 成員 B 的定義在 subgraph 內
    # C 不是成員，不該被圈進去
    assert "歸還確認" not in block


# ──────────────────────────────────────────────────────────────────────────────
# delete：刪邊只刪那條、刪節點連相連邊一起刪
# ──────────────────────────────────────────────────────────────────────────────
def test_delete_edge_removes_only_that_edge() -> None:
    gestures = [{"kind": "delete", "target": "edge:A->B", "confidence": 1.0}]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert "A --> B" not in new       # 目標邊消失
    assert "B --> C" in new           # 其他邊保留
    assert 'A["應用程式"]' in new      # 節點不受影響
    assert 'B["媒合"]' in new


def test_delete_node_removes_definition_and_connected_edges() -> None:
    gestures = [{"kind": "delete", "target": "A", "confidence": 1.0}]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert 'A["應用程式"]' not in new  # 定義消失
    assert "A --> B" not in new        # 相連邊消失
    assert "--> A" not in new
    assert 'B["媒合"]' in new           # 其他節點保留
    assert "B --> C" in new            # 不相連的邊保留


def test_delete_node_preserves_inline_defined_neighbour() -> None:
    """刪掉行內定義邊上的一端，另一端（帶標籤）不能跟著消失。"""
    gestures = [{"kind": "delete", "target": "Goal", "confidence": 1.0}]
    new = rewrite_mmd(INLINE_MMD, gestures)["new_mmd"]
    assert "目標：鄰里合作" not in new   # Goal 連同標籤消失
    assert "意圖：閒置工具共享" in new    # Intent 的標籤被保住
    assert "場景：鄰居借工具" in new


# ──────────────────────────────────────────────────────────────────────────────
# label：改節點顯示文字（id 不變）、設邊標籤
# ──────────────────────────────────────────────────────────────────────────────
def test_label_node_changes_text_keeps_id() -> None:
    gestures = [
        {"kind": "label", "target": "A", "text": "使用者 App", "confidence": 1.0}
    ]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert "使用者 App" in new
    assert "應用程式" not in new
    assert 'A["' in new  # id 保留


def test_label_edge_sets_edge_label() -> None:
    gestures = [
        {"kind": "label", "target": "edge:B->C", "text": "確認", "confidence": 1.0}
    ]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert 'B -->|"確認"| C' in new


# ──────────────────────────────────────────────────────────────────────────────
# 歧義先問：任一 confidence < 0.6 → 回 question、原圖不動
# ──────────────────────────────────────────────────────────────────────────────
def test_low_confidence_returns_question_without_editing() -> None:
    gestures = [{"kind": "connect", "from": "A", "to": "C", "confidence": 0.3}]
    result = rewrite_mmd(BASIC_MMD, gestures)
    assert "question" in result
    assert "new_mmd" not in result
    assert isinstance(result["question"], str) and result["question"].strip()
    # 原圖字串未被改動（函式為純函式）
    assert "A --> C" not in BASIC_MMD


def test_low_confidence_blocks_even_when_mixed_with_confident() -> None:
    gestures = [
        {"kind": "connect", "from": "A", "to": "C", "confidence": 1.0},
        {"kind": "delete", "target": "B", "confidence": 0.4},
    ]
    result = rewrite_mmd(BASIC_MMD, gestures)
    assert "question" in result
    assert "new_mmd" not in result


# ──────────────────────────────────────────────────────────────────────────────
# 邊界：非 flowchart raise、edge target 格式錯拒絕、schema 不合 raise
# ──────────────────────────────────────────────────────────────────────────────
def test_non_flowchart_raises() -> None:
    gestures = [{"kind": "connect", "from": "Alice", "to": "Bob", "confidence": 1.0}]
    with pytest.raises(UnsupportedDiagramError):
        rewrite_mmd(NON_FLOW_MMD, gestures)


def test_malformed_edge_target_rejected() -> None:
    gestures = [{"kind": "delete", "target": "edge:A", "confidence": 1.0}]
    with pytest.raises(RewriteError):
        rewrite_mmd(BASIC_MMD, gestures)


def test_invalid_gesture_schema_raises() -> None:
    # connect 缺 from/to → 不合 anchored-gesture schema
    gestures = [{"kind": "connect", "confidence": 1.0}]
    with pytest.raises(SchemaValidationError):
        rewrite_mmd(BASIC_MMD, gestures)


def test_label_missing_edge_target_rejected() -> None:
    gestures = [
        {"kind": "label", "target": "edge:X->Y", "text": "無此邊", "confidence": 1.0}
    ]
    with pytest.raises(RewriteError):
        rewrite_mmd(BASIC_MMD, gestures)


# ──────────────────────────────────────────────────────────────────────────────
# 不變式 15：text／name 欄位防禦性過清洗通道
# ──────────────────────────────────────────────────────────────────────────────
def test_text_is_sanitized_control_chars_removed() -> None:
    gestures = [
        {"kind": "connect", "from": "A", "to": "C", "text": "借\x00用", "confidence": 1.0}
    ]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert "\x00" not in new
    assert '借用' in new


def test_group_name_is_sanitized() -> None:
    gestures = [
        {
            "kind": "group",
            "members": ["A", "B"],
            "name": "信任\x07模組",
            "confidence": 1.0,
        }
    ]
    new = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert "\x07" not in new
    assert "信任模組" in new


# ──────────────────────────────────────────────────────────────────────────────
# 決定性：同一份輸入兩次結果完全相同
# ──────────────────────────────────────────────────────────────────────────────
def test_deterministic_same_output_twice() -> None:
    gestures = [
        {"kind": "connect", "from": "A", "to": "C", "confidence": 1.0},
        {"kind": "label", "target": "B", "text": "配對", "confidence": 1.0},
    ]
    a = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    b = rewrite_mmd(BASIC_MMD, gestures)["new_mmd"]
    assert a == b


# ──────────────────────────────────────────────────────────────────────────────
# CLI：--gestures 吃 JSON 字串與 @檔案；不合法 exit 2
# ──────────────────────────────────────────────────────────────────────────────
def _run_cli(args: list[str], cwd: Path = REPO_ROOT) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(REWRITE_PY), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        cwd=str(cwd),
    )


def test_cli_json_string_returns_new_mmd() -> None:
    gestures = json.dumps(
        [{"kind": "connect", "from": "A", "to": "C", "confidence": 1.0}],
        ensure_ascii=False,
    )
    proc = _run_cli(
        ["--mmd", str(FIXTURES / "flow-basic.mmd"), "--gestures", gestures]
    )
    assert proc.returncode == 0, proc.stderr
    out = json.loads(proc.stdout)
    assert "A --> C" in out["new_mmd"]


def test_cli_at_file_argument(tmp_path: Path) -> None:
    gpath = tmp_path / "gestures.json"
    gpath.write_text(
        json.dumps(
            [{"kind": "delete", "target": "edge:A->B", "confidence": 1.0}],
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    proc = _run_cli(
        ["--mmd", str(FIXTURES / "flow-basic.mmd"), "--gestures", f"@{gpath}"]
    )
    assert proc.returncode == 0, proc.stderr
    out = json.loads(proc.stdout)
    assert "A --> B" not in out["new_mmd"]


def test_cli_low_confidence_returns_question() -> None:
    gestures = json.dumps(
        [{"kind": "connect", "from": "A", "to": "C", "confidence": 0.2}],
        ensure_ascii=False,
    )
    proc = _run_cli(
        ["--mmd", str(FIXTURES / "flow-basic.mmd"), "--gestures", gestures]
    )
    assert proc.returncode == 0, proc.stderr
    out = json.loads(proc.stdout)
    assert "question" in out and "new_mmd" not in out


def test_cli_bad_schema_exits_2() -> None:
    gestures = json.dumps([{"kind": "connect", "confidence": 1.0}])
    proc = _run_cli(
        ["--mmd", str(FIXTURES / "flow-basic.mmd"), "--gestures", gestures]
    )
    assert proc.returncode == 2


def test_cli_non_flowchart_exits_2() -> None:
    gestures = json.dumps(
        [{"kind": "connect", "from": "Alice", "to": "Bob", "confidence": 1.0}]
    )
    proc = _run_cli(
        ["--mmd", str(FIXTURES / "non-flowchart.mmd"), "--gestures", gestures]
    )
    assert proc.returncode == 2


# ──────────────────────────────────────────────────────────────────────────────
# mmdlint 真渲染：所有產出的 new_mmd 都畫得出來（慢）
# ──────────────────────────────────────────────────────────────────────────────
_LINT_CASES: dict[str, list[dict]] = {
    "connect": [{"kind": "connect", "from": "A", "to": "C", "confidence": 1.0}],
    "connect_text": [
        {"kind": "connect", "from": "A", "to": "C", "text": "借用", "confidence": 1.0}
    ],
    "group": [
        {"kind": "group", "members": ["A", "B"], "name": "信任模組", "confidence": 1.0}
    ],
    "delete_edge": [{"kind": "delete", "target": "edge:A->B", "confidence": 1.0}],
    "delete_node": [{"kind": "delete", "target": "A", "confidence": 1.0}],
    "label_node": [
        {"kind": "label", "target": "A", "text": "使用者 App", "confidence": 1.0}
    ],
    "label_edge": [
        {"kind": "label", "target": "edge:B->C", "text": "確認", "confidence": 1.0}
    ],
}


@pytest.mark.slow
@pytest.mark.skipif(not _mmdc_available(), reason="mmdc（mermaid-cli）未安裝")
@pytest.mark.parametrize("name", sorted(_LINT_CASES))
def test_outputs_pass_mmdlint(name: str, tmp_path: Path) -> None:
    import mmdlint  # 延後匯入，避免無 mmdc 環境時觸發

    new = rewrite_mmd(BASIC_MMD, _LINT_CASES[name])["new_mmd"]
    mmd_file = tmp_path / f"{name}.mmd"
    mmd_file.write_text(new, encoding="utf-8")
    result = mmdlint.lint_mmd(mmd_file)
    assert result["ok"], f"{name} 產出無法渲染：{result['error']}\n---\n{new}"


@pytest.mark.slow
@pytest.mark.skipif(not _mmdc_available(), reason="mmdc（mermaid-cli）未安裝")
def test_inline_group_output_passes_mmdlint(tmp_path: Path) -> None:
    import mmdlint

    gestures = [
        {
            "kind": "group",
            "members": ["Goal", "Intent"],
            "name": "起點",
            "confidence": 1.0,
        }
    ]
    new = rewrite_mmd(INLINE_MMD, gestures)["new_mmd"]
    mmd_file = tmp_path / "inline_group.mmd"
    mmd_file.write_text(new, encoding="utf-8")
    result = mmdlint.lint_mmd(mmd_file)
    assert result["ok"], f"行內 group 產出無法渲染：{result['error']}\n---\n{new}"


# ──────────────────────────────────────────────────────────────────────────────
# 節點 id 白名單（審查 MEDIUM 的補強：id 是語法位置不是資料，格式不合一律拒絕）
# ──────────────────────────────────────────────────────────────────────────────
class TestNodeIdValidation:
    def test_connect_with_whitespace_id_rejected(self) -> None:
        with pytest.raises(RewriteError, match="connect.from"):
            rewrite_mmd(BASIC_MMD, [{"kind": "connect", "from": "A B",
                                     "to": "C", "confidence": 1.0}])

    def test_connect_with_newline_id_rejected(self) -> None:
        with pytest.raises(RewriteError):
            rewrite_mmd(BASIC_MMD, [{"kind": "connect", "from": "A",
                                     "to": "C\nD[x] --> E", "confidence": 1.0}])

    def test_group_member_with_syntax_chars_rejected(self) -> None:
        with pytest.raises(RewriteError, match="group.members"):
            rewrite_mmd(BASIC_MMD, [{"kind": "group", "members": ["A", 'B["x"]'],
                                     "name": "組", "confidence": 1.0}])

    def test_edge_target_endpoint_with_space_rejected(self) -> None:
        with pytest.raises(RewriteError):
            rewrite_mmd(BASIC_MMD, [{"kind": "delete", "target": "edge:A x->B",
                                     "confidence": 1.0}])

    def test_id_validation_happens_even_for_low_confidence(self) -> None:
        # 壞 id ＋低信心：驗證在歧義判斷之前，直接拒絕、不回 question
        with pytest.raises(RewriteError):
            rewrite_mmd(BASIC_MMD, [{"kind": "connect", "from": "A B",
                                     "to": "C", "confidence": 0.3}])

    def test_normal_ids_with_dots_dashes_pass(self) -> None:
        result = rewrite_mmd(BASIC_MMD, [{"kind": "connect", "from": "A",
                                          "to": "B", "confidence": 1.0}])
        assert "new_mmd" in result
