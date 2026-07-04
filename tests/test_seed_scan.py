"""C-19 種子抽取腳本（seed_scan）測試。

測試策略（照 PLAN C-19 規格卡逐條落地）：
  - 固定 fixture repo（tests/fixtures/sample-repo/）的邊集合必須與預期完全一致，
    Python 與 JS 各自逐條斷言。
  - 孤兒檔（orphan.py）要出現在 nodes、但不得有任何邊碰到它。
  - 決定性：同一 repo 跑兩次 CLI，stdout 位元完全相同（json 與 mmd 都驗）。
  - 空資料夾 → 空 nodes/edges＋「找不到可掃的程式碼」warning（exit 0，誠實不編造）。
  - repo 路徑不存在 → exit 2（fail-closed）。
  - node_modules 內的誘餌檔絕不能被掃到。
  - --format mmd 首行是 %% 註解且含「推測」；真渲染過 mmdlint（@pytest.mark.slow）。
  - 唯讀約束 O-1：掃描前後 fixture repo 的檔案清單與大小不變。
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import seed_scan  # noqa: E402 — conftest.py 已把 scripts/ 加入 sys.path

# ──────────────────────────────────────────────────────────────────────────────
# 共用常數
# ──────────────────────────────────────────────────────────────────────────────
REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPT = REPO_ROOT / "src" / "jarvis" / "scripts" / "seed_scan.py"
SAMPLE_REPO = REPO_ROOT / "tests" / "fixtures" / "sample-repo"

# fixture repo 的完整預期：節點 id → 相對路徑
EXPECTED_NODES: dict[str, str] = {
    "app": "app.py",
    "models": "models.py",
    "orphan": "orphan.py",
    "utils": "utils.py",
    "web_helpers": "web/helpers.js",
    "web_index": "web/index.js",
    "web_view": "web/view.js",
}

EXPECTED_PY_EDGES: set[tuple[str, str]] = {
    ("app", "utils"),
    ("app", "models"),
    ("models", "utils"),
}

EXPECTED_JS_EDGES: set[tuple[str, str]] = {
    ("web_index", "web_view"),
    ("web_index", "web_helpers"),
    ("web_view", "web_helpers"),
}

# rewrite.py 的節點 id 白名單（同一條規則，抄過來當合約測試）
_NODE_ID_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$")

IS_WINDOWS = sys.platform == "win32"
_LOCAL_MMDC = REPO_ROOT / "node_modules" / ".bin" / ("mmdc.cmd" if IS_WINDOWS else "mmdc")


def _mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或 npx）。"""
    return _LOCAL_MMDC.exists() or shutil.which("npx") is not None


def _run_cli(*args: str) -> subprocess.CompletedProcess:
    """以子行程執行 CLI（公開介面），回傳 bytes stdout 供位元比較。"""
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        cwd=REPO_ROOT,
    )


@pytest.fixture(scope="module")
def sample_result() -> dict:
    """整個測試模組共用一次掃描結果（fixture repo 是唯讀固定資料）。"""
    return seed_scan.scan_repo(SAMPLE_REPO)


def _edge_set(result: dict) -> set[tuple[str, str]]:
    return {(e["from"], e["to"]) for e in result["edges"]}


# ──────────────────────────────────────────────────────────────────────────────
# 1. fixture repo 的邊集合與預期完全一致（Python 與 JS 逐條斷言）
# ──────────────────────────────────────────────────────────────────────────────


def test_python_edges_exact(sample_result: dict) -> None:
    """Python 內部 import 邊：逐條存在，且 Python 節點相關的邊恰好只有這些。"""
    edges = _edge_set(sample_result)
    assert ("app", "utils") in edges, "app.py 的 import utils 應成邊"
    assert ("app", "models") in edges, "app.py 的 from models import Book 應成邊"
    assert ("models", "utils") in edges, "models.py 的 import utils 應成邊"
    py_ids = {"app", "models", "utils", "orphan"}
    py_edges = {e for e in edges if e[0] in py_ids or e[1] in py_ids}
    assert py_edges == EXPECTED_PY_EDGES, f"Python 邊集合不符：{sorted(py_edges)}"


def test_js_edges_exact(sample_result: dict) -> None:
    """JS 內部 import/require 邊：逐條存在，且 JS 節點相關的邊恰好只有這些。"""
    edges = _edge_set(sample_result)
    assert ("web_index", "web_view") in edges, "index.js 的 import ... from './view.js' 應成邊"
    assert ("web_index", "web_helpers") in edges, "index.js 的 require('./helpers') 應成邊"
    assert ("web_view", "web_helpers") in edges, "view.js 的 import ... from './helpers.js' 應成邊"
    js_ids = {"web_index", "web_view", "web_helpers"}
    js_edges = {e for e in edges if e[0] in js_ids or e[1] in js_ids}
    assert js_edges == EXPECTED_JS_EDGES, f"JS 邊集合不符：{sorted(js_edges)}"


def test_full_edge_set_exact(sample_result: dict) -> None:
    """整張圖的邊集合＝Python 邊∪JS 邊，一條不多（外部套件 json/os/react 都不成邊）。"""
    assert _edge_set(sample_result) == EXPECTED_PY_EDGES | EXPECTED_JS_EDGES


def test_nodes_exact(sample_result: dict) -> None:
    """節點 id→path 對照與預期完全一致（含孤兒檔；不含 node_modules 誘餌）。"""
    mapping = {n["id"]: n["path"] for n in sample_result["nodes"]}
    assert mapping == EXPECTED_NODES, f"節點對照不符：{mapping}"


# ──────────────────────────────────────────────────────────────────────────────
# 2. 孤兒檔／白名單／confidence／node_modules
# ──────────────────────────────────────────────────────────────────────────────


def test_orphan_in_nodes_but_no_edges(sample_result: dict) -> None:
    """孤兒檔要出現在 nodes，但沒有任何邊的任一端是它。"""
    ids = {n["id"] for n in sample_result["nodes"]}
    assert "orphan" in ids
    touching = [e for e in _edge_set(sample_result) if "orphan" in e]
    assert touching == [], f"孤兒檔不該有邊：{touching}"


def test_node_ids_match_rewrite_whitelist(sample_result: dict) -> None:
    """所有節點 id 都要符合 rewrite 的白名單（英數＋_.-，首字元英數或底線）。"""
    for n in sample_result["nodes"]:
        assert _NODE_ID_RE.match(n["id"]), f"id 不合白名單：{n['id']!r}"


def test_confidence_is_guessed(sample_result: dict) -> None:
    """種子是推測（ADR-6）：confidence 固定為 guessed，誠實標示。"""
    assert sample_result["confidence"] == "guessed"


def test_node_modules_not_scanned(sample_result: dict) -> None:
    """node_modules 內的誘餌檔絕不能出現在 nodes 或 edges。"""
    for n in sample_result["nodes"]:
        assert not n["path"].startswith("node_modules"), f"掃到 node_modules：{n}"
    for e in sample_result["edges"]:
        assert "decoy" not in e["from"] and "decoy" not in e["to"]


# ──────────────────────────────────────────────────────────────────────────────
# 3. 決定性：兩次掃描輸出位元相同
# ──────────────────────────────────────────────────────────────────────────────


def test_deterministic_json_output_byte_identical() -> None:
    """同一 repo 跑兩次 CLI（json），stdout 位元完全相同。"""
    a = _run_cli(str(SAMPLE_REPO))
    b = _run_cli(str(SAMPLE_REPO))
    assert a.returncode == 0, a.stderr.decode("utf-8", "replace")
    assert b.returncode == 0
    assert a.stdout == b.stdout, "兩次掃描的 JSON 輸出不一致（違反決定性）"
    assert a.stdout, "stdout 不該是空的"


def test_deterministic_mmd_output_byte_identical() -> None:
    """同一 repo 跑兩次 CLI（mmd），stdout 位元完全相同。"""
    a = _run_cli(str(SAMPLE_REPO), "--format", "mmd")
    b = _run_cli(str(SAMPLE_REPO), "--format", "mmd")
    assert a.returncode == 0, a.stderr.decode("utf-8", "replace")
    assert a.stdout == b.stdout, "兩次掃描的 mmd 輸出不一致（違反決定性）"


# ──────────────────────────────────────────────────────────────────────────────
# 4. CLI 行為：空資料夾／不存在路徑／utf-8 輸出
# ──────────────────────────────────────────────────────────────────────────────


def test_empty_dir_yields_empty_result_with_warning(tmp_path: Path) -> None:
    """空資料夾 → exit 0、空 nodes/edges＋「找不到可掃的程式碼」warning。"""
    proc = _run_cli(str(tmp_path))
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    text = proc.stdout.decode("utf-8")
    # ensure_ascii=False：中文 warning 必須以原字直接輸出，不是 \uXXXX 逃脫
    assert "找不到可掃的程式碼" in text
    data = json.loads(text)
    assert data["nodes"] == []
    assert data["edges"] == []
    assert data["confidence"] == "guessed"
    assert any("找不到可掃的程式碼" in w for w in data["warnings"])


def test_nonexistent_repo_exits_2() -> None:
    """repo 路徑不存在 → exit 2（fail-closed），stderr 有說明。"""
    proc = _run_cli(str(REPO_ROOT / "no-such-dir-xyz"))
    assert proc.returncode == 2
    assert proc.stderr.decode("utf-8", "replace").strip(), "exit 2 應附一句人話說明"


def test_scan_is_read_only() -> None:
    """唯讀約束 O-1：掃描前後 fixture repo 檔案清單與大小完全不變。"""

    def snapshot() -> list[tuple[str, int]]:
        return sorted(
            (p.relative_to(SAMPLE_REPO).as_posix(), p.stat().st_size)
            for p in SAMPLE_REPO.rglob("*")
            if p.is_file()
        )

    before = snapshot()
    proc = _run_cli(str(SAMPLE_REPO))
    assert proc.returncode == 0
    assert snapshot() == before, "掃描不得寫入目標 repo（O-1）"


# ──────────────────────────────────────────────────────────────────────────────
# 5. 壞檔案：編碼壞／語法壞 → 記 warning 繼續，不整批炸掉
# ──────────────────────────────────────────────────────────────────────────────


def test_broken_encoding_warns_and_continues(tmp_path: Path) -> None:
    """編碼壞的檔案 → 記 warning、節點仍列出（檔案確實存在），其他檔照掃。"""
    (tmp_path / "good.py").write_text("import bad\n", encoding="utf-8")
    (tmp_path / "bad.py").write_bytes(b"\xff\xfe\x80 not utf-8 \x9d")
    result = seed_scan.scan_repo(tmp_path)
    ids = {n["id"] for n in result["nodes"]}
    assert {"good", "bad"} <= ids, "壞檔與好檔都應列為節點"
    assert any("bad.py" in w for w in result["warnings"]), "應有指名 bad.py 的 warning"
    # good.py import bad → bad.py 雖讀不了，但它存在，邊仍應成立
    assert ("good", "bad") in _edge_set(result)


def test_python_syntax_error_warns_and_continues(tmp_path: Path) -> None:
    """語法壞的 .py → 記 warning 略過該檔的邊；別的檔 import 它照樣成邊。"""
    (tmp_path / "broken.py").write_text("def oops(:\n", encoding="utf-8")
    (tmp_path / "ok.py").write_text("import broken\n", encoding="utf-8")
    result = seed_scan.scan_repo(tmp_path)
    assert any("broken.py" in w for w in result["warnings"])
    assert ("ok", "broken") in _edge_set(result)


def test_utf8_bom_files_still_yield_edges(tmp_path: Path) -> None:
    """UTF-8 BOM 檔（Windows 編輯器常見）不該被當壞檔：邊照抽、無 warning。"""
    (tmp_path / "bom.py").write_bytes(b"\xef\xbb\xbfimport target\n")
    (tmp_path / "target.py").write_text("", encoding="utf-8")
    (tmp_path / "bomjs.js").write_bytes(b"\xef\xbb\xbfimport { a } from './tjs.js';\n")
    (tmp_path / "tjs.js").write_text("", encoding="utf-8")
    result = seed_scan.scan_repo(tmp_path)
    edges = _edge_set(result)
    assert ("bom", "target") in edges, f"BOM 的 .py 應照常抽邊：{edges}"
    assert ("bomjs", "tjs") in edges, f"BOM 的 .js 應照常抽邊：{edges}"
    assert result["warnings"] == [], "BOM 是合法編碼，不該記 warning"


# ──────────────────────────────────────────────────────────────────────────────
# 5.5 檔名撞 mermaid 保留字：id 要閃開，mmd 才渲染得過
# ──────────────────────────────────────────────────────────────────────────────


def _reserved_name_repo(tmp_path: Path) -> Path:
    """固定小 repo：檔名全是 mermaid 保留字（end.py 這種名字真的存在）。"""
    (tmp_path / "end.py").write_text("import start\n", encoding="utf-8")
    (tmp_path / "start.py").write_text("import end\n", encoding="utf-8")
    (tmp_path / "graph-utils.js").write_text("", encoding="utf-8")
    (tmp_path / "subgraph.js").write_text("const g = require('./graph-utils');\n", encoding="utf-8")
    return tmp_path


def test_mermaid_reserved_filenames_get_safe_ids(tmp_path: Path) -> None:
    """end.py／graph-utils.js 這類檔名：id 第一段補底線，白名單仍過、邊仍連對。"""
    result = seed_scan.scan_repo(_reserved_name_repo(tmp_path))
    mapping = {n["path"]: n["id"] for n in result["nodes"]}
    assert mapping["end.py"] == "end_"
    assert mapping["graph-utils.js"] == "graph_-utils"
    assert mapping["subgraph.js"] == "subgraph_"
    for node_id in mapping.values():
        assert _NODE_ID_RE.match(node_id), f"id 不合白名單：{node_id!r}"
    edges = _edge_set(result)
    assert ("end_", "start") in edges
    assert ("start", "end_") in edges
    assert ("subgraph_", "graph_-utils") in edges


@pytest.mark.slow
@pytest.mark.skipif(not _mmdc_available(), reason="mmdc（mermaid-cli）未安裝，無法真渲染")
def test_mermaid_reserved_filenames_mmd_still_renders(tmp_path: Path) -> None:
    """保留字檔名的 repo，--format mmd 輸出仍要過 mmdlint（真渲染）。"""
    import mmdlint  # noqa: E402 — conftest.py 已把 scripts/ 加入 sys.path

    result = seed_scan.scan_repo(_reserved_name_repo(tmp_path))
    mmd_file = tmp_path / "reserved.mmd"
    mmd_file.write_text(seed_scan.to_mmd(result), encoding="utf-8")
    lint = mmdlint.lint_mmd(mmd_file)
    assert lint["ok"] is True, f"mmdlint 失敗：{lint['error']}"


# ──────────────────────────────────────────────────────────────────────────────
# 5.7 src-layout：import 根不在 repo 根，也要能解出內部邊
# ──────────────────────────────────────────────────────────────────────────────


def test_src_layout_absolute_imports_resolve(tmp_path: Path) -> None:
    """src/ layout 或「腳本在自己資料夾裡跑」的 repo，絕對 import 也要成邊。"""
    # 情境 A：腳本資料夾直跑（sys.path 含腳本所在資料夾）
    (tmp_path / "scripts" / "lib").mkdir(parents=True)
    (tmp_path / "scripts" / "tool.py").write_text(
        "from lib.helper import thing\n", encoding="utf-8"
    )
    (tmp_path / "scripts" / "lib" / "helper.py").write_text("", encoding="utf-8")
    # 情境 B：src/ layout（import 根是 src/，不是 repo 根）
    (tmp_path / "src" / "pkg").mkdir(parents=True)
    (tmp_path / "src" / "pkg" / "a.py").write_text("import pkg.b\n", encoding="utf-8")
    (tmp_path / "src" / "pkg" / "b.py").write_text("", encoding="utf-8")
    edges = _edge_set(seed_scan.scan_repo(tmp_path))
    assert ("scripts_tool", "scripts_lib_helper") in edges, f"情境 A 漏邊：{edges}"
    assert ("src_pkg_a", "src_pkg_b") in edges, f"情境 B 漏邊：{edges}"


def test_root_index_still_wins_over_prefix_fallback(tmp_path: Path) -> None:
    """根層級解析優先：根有 utils.py 時，sub/main.py 的 import utils 連向根（行為不變）。"""
    (tmp_path / "utils.py").write_text("", encoding="utf-8")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "main.py").write_text("import utils\n", encoding="utf-8")
    edges = _edge_set(seed_scan.scan_repo(tmp_path))
    assert ("sub_main", "utils") in edges


# ──────────────────────────────────────────────────────────────────────────────
# 6. --format mmd：首行「推測」註解＋真渲染過 mmdlint
# ──────────────────────────────────────────────────────────────────────────────


def test_mmd_first_line_marks_guessed() -> None:
    """mmd 首行必須是 %% 註解且含「推測」；主體是 flowchart，節點標籤用模組名。"""
    proc = _run_cli(str(SAMPLE_REPO), "--format", "mmd")
    assert proc.returncode == 0, proc.stderr.decode("utf-8", "replace")
    lines = proc.stdout.decode("utf-8").splitlines()
    assert lines, "mmd 輸出不該是空的"
    assert lines[0].startswith("%%"), f"首行應為 %% 註解：{lines[0]!r}"
    assert "推測" in lines[0], f"首行應含「推測」：{lines[0]!r}"
    body = "\n".join(lines)
    assert "flowchart" in body
    # 節點標籤用模組名（Python 用點分、JS 保留路徑感）
    assert 'app["app"]' in body
    assert 'web_index["web/index"]' in body
    # 邊
    assert "app --> utils" in body
    assert "web_index --> web_view" in body


@pytest.mark.slow
@pytest.mark.skipif(not _mmdc_available(), reason="mmdc（mermaid-cli）未安裝，無法真渲染")
def test_mmd_output_passes_mmdlint(tmp_path: Path) -> None:
    """--format mmd 的輸出必須過 mmdlint（mmdc 真渲染）。"""
    import mmdlint  # noqa: E402 — conftest.py 已把 scripts/ 加入 sys.path

    proc = _run_cli(str(SAMPLE_REPO), "--format", "mmd")
    assert proc.returncode == 0
    mmd_file = tmp_path / "seed-draft.mmd"
    mmd_file.write_bytes(proc.stdout)
    result = mmdlint.lint_mmd(mmd_file)
    assert result["ok"] is True, f"mmdlint 失敗：{result['error']}"
