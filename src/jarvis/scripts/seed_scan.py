"""C-19 種子抽取腳本（seed_scan）——brown-field 依賴圖草稿。

白話導讀：這支腳本「只讀不寫」地掃一個現成專案，猜出「誰 import 誰」，
輸出一張標明「推測」的依賴圖草稿（種子）。它永遠只是選配（ADR-6）：
拿去對談裡問使用者「我從你的程式碼猜了這張，對不對？」，可整張推翻，
絕不擋 green-field 零程式碼主路徑。

規則（誠實、決定性、fail-closed）：
  - Python 用 ast 解析 import／from-import，只收 repo 內部模組的邊；
    對外部套件（json、os、react……）的 import 一律忽略。
  - JS/TS 用 regex 收 import ... from './x' 與 require('./x')，
    同樣只收 repo 內部相對路徑（不以 . 開頭的一律視為外部）。
  - 略過 node_modules／.git／__pycache__／.design 等目錄（含所有 . 開頭目錄）。
  - 檔案讀取或解析失敗 → 記 warning 繼續，不整批炸掉；
    該檔仍列為節點（它確實存在），只是抽不出邊。
  - 決定性：檔案清單、節點、邊、warnings 全部排序，
    同 repo 兩次掃描輸出位元完全相同。
  - 唯讀（約束 O-1）：絕不寫入目標 repo，結果只走 stdout。

節點 id 規則：相對路徑去副檔名、路徑分隔轉底線，
不合白名單（英數＋ _ . -）的字元一律轉底線——與 rewrite 的節點 id 白名單相容。
另外 id 第一段撞 mermaid 保留字（end、graph……）就補一個底線，
否則 --format mmd 的輸出會渲染不過（檔名叫 end.py 的 repo 真的存在）。

CLI 用法：
    python src/jarvis/scripts/seed_scan.py <repo路徑> [--format json|mmd]

    --format json（預設）：stdout 輸出
        {"nodes": [{"id", "path"}], "edges": [{"from", "to"}],
         "confidence": "guessed", "warnings": [...]}
    --format mmd：輸出 flowchart 依賴圖草稿，
        首行註解「%% 種子草稿（推測）……」，節點標籤用模組名。

    exit 0 → 掃描完成（含 0 個程式檔的誠實空結果）
    exit 2 → repo 路徑不存在（或不是資料夾）
"""
from __future__ import annotations

import argparse
import ast
import json
import os
import posixpath
import re
import sys
from pathlib import Path, PurePosixPath

# ──────────────────────────────────────────────────────────────────────────────
# 常數：略過目錄、副檔名、id 白名單
# ──────────────────────────────────────────────────────────────────────────────

# 不掃的目錄（另外：所有以 . 開頭的目錄一律略過，涵蓋 .git／.design 等）
_SKIP_DIRS = frozenset(
    {
        "node_modules",
        "__pycache__",
        "venv",
        "dist",
        "build",
        "coverage",
        "site-packages",
    }
)

_PY_EXTS = frozenset({".py"})
# tuple 保持嘗試順序固定（決定性）：解析 './x' 這種無副檔名匯入時逐一補副檔名試
_JS_EXTS: tuple[str, ...] = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs")

# 與 rewrite.py 的節點 id 白名單同一條規則：僅允許英數、_、.、-
_ID_BAD_CHAR_RE = re.compile(r"[^A-Za-z0-9_.-]")
_ID_HEAD_OK_RE = re.compile(r"^[A-Za-z0-9_]")

# mermaid flowchart 的保留字（mmdc 實測會 parse error 的字，大小寫敏感）：
# 節點 id 的「第一段」（第一個 . 或 - 之前）恰好等於這些字就炸，
# 例如檔名 end.py → id "end"、graph-utils.js → id "graph-utils" 都會讓渲染掛掉；
# 在第一段後補一個底線（end → end_）即可安全渲染，且仍符合 id 白名單。
_MERMAID_RESERVED = frozenset(
    {
        "end",
        "graph",
        "subgraph",
        "flowchart",
        "style",
        "classDef",
        "class",
        "linkStyle",
        "interpolate",
    }
)

# ──────────────────────────────────────────────────────────────────────────────
# JS/TS 匯入語法的 regex（只認字面字串；動態組字串的匯入誠實放棄）
# ──────────────────────────────────────────────────────────────────────────────

_RE_IMPORT_FROM = re.compile(r"\bimport\s+[\w$*{},\s]+?\s*from\s*['\"]([^'\"]+)['\"]")
_RE_EXPORT_FROM = re.compile(r"\bexport\s+[\w$*{},\s]+?\s*from\s*['\"]([^'\"]+)['\"]")
_RE_IMPORT_BARE = re.compile(r"\bimport\s*['\"]([^'\"]+)['\"]")
_RE_REQUIRE = re.compile(r"\brequire\s*\(\s*['\"]([^'\"]+)['\"]\s*\)")
_RE_IMPORT_DYNAMIC = re.compile(r"\bimport\s*\(\s*['\"]([^'\"]+)['\"]\s*\)")

_JS_IMPORT_PATTERNS = (
    _RE_IMPORT_FROM,
    _RE_EXPORT_FROM,
    _RE_IMPORT_BARE,
    _RE_REQUIRE,
    _RE_IMPORT_DYNAMIC,
)

# mmd 草稿首行（PLAN C-19：首行註解必含「推測」）
_MMD_HEADER = "%% 種子草稿（推測）：由程式碼自動預填，可整張推翻"


# ──────────────────────────────────────────────────────────────────────────────
# 檔案走訪與命名
# ──────────────────────────────────────────────────────────────────────────────


def _iter_code_files(root: Path) -> list[str]:
    """列出 repo 內所有程式檔的相對路徑（posix 斜線、排序後——決定性的基礎）。"""
    found: list[str] = []
    for dirpath, dirnames, filenames in os.walk(root):
        # 原地過濾＋排序子目錄：跳過黑名單與 . 開頭目錄，走訪順序固定
        dirnames[:] = sorted(
            d for d in dirnames if d not in _SKIP_DIRS and not d.startswith(".")
        )
        for fn in sorted(filenames):
            ext = PurePosixPath(fn).suffix.lower()
            if ext in _PY_EXTS or ext in _JS_EXTS:
                rel = (Path(dirpath) / fn).relative_to(root).as_posix()
                found.append(rel)
    return sorted(found)


def _module_label(rel: str) -> str:
    """模組名（給人看的標籤）：去副檔名；Python 用點連接，JS/TS 保留斜線。"""
    p = PurePosixPath(rel)
    base = p.with_suffix("").as_posix()
    if p.suffix.lower() in _PY_EXTS:
        if base.endswith("/__init__"):
            base = base[: -len("/__init__")]
        return base.replace("/", ".")
    return base


def _node_id_from(rel: str) -> str:
    """相對路徑 → 節點 id：去副檔名、路徑分隔轉底線、壞字元轉底線。

    另外閃開 mermaid 保留字：id 第一段（第一個 . 或 - 之前）撞保留字
    就在那一段後補底線，否則 --format mmd 的輸出會渲染不過。
    """
    p = PurePosixPath(rel)
    base = p.with_suffix("").as_posix()
    if p.suffix.lower() in _PY_EXTS and base.endswith("/__init__"):
        base = base[: -len("/__init__")]
    raw = base.replace("/", "_")
    safe = _ID_BAD_CHAR_RE.sub("_", raw)
    if not _ID_HEAD_OK_RE.match(safe):
        safe = "m_" + safe  # 首字元不合白名單（如 -）→ 補固定前綴
    parts = re.split(r"([.-])", safe, maxsplit=1)  # ["第一段", 分隔符, 其餘]（無分隔符時只有第一段）
    if parts[0] in _MERMAID_RESERVED:
        parts[0] = parts[0] + "_"
        safe = "".join(parts)
    return safe


def _assign_ids(rel_paths: list[str], warnings: list[str]) -> dict[str, str]:
    """替每個檔案配一個穩定 id；撞名時按排序順序補流水號並記 warning。"""
    ids: dict[str, str] = {}
    used: set[str] = set()
    for rel in rel_paths:  # rel_paths 已排序 → 撞名的補號順序固定
        cand = _node_id_from(rel)
        final = cand
        n = 2
        while final in used:
            final = f"{cand}_{n}"
            n += 1
        if final != cand:
            warnings.append(f"節點 id 撞名：{rel} 改用 {final}")
        ids[rel] = final
        used.add(final)
    return ids


def _read_text(path: Path, rel: str, warnings: list[str]) -> str | None:
    """讀檔並以 UTF-8 解碼；失敗記 warning 回 None（不整批炸掉）。

    用 utf-8-sig 而不是 utf-8：Windows 編輯器常在檔頭塞 BOM，
    Python 本身接受這種檔，但 ast.parse 收到殘留的 BOM 字元會炸；
    utf-8-sig 有 BOM 就剝掉、沒 BOM 行為完全相同。
    """
    try:
        data = path.read_bytes()
    except OSError as exc:
        warnings.append(f"檔案讀取失敗，略過：{rel}（{exc.__class__.__name__}）")
        return None
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        warnings.append(f"檔案編碼不是 UTF-8，略過：{rel}")
        return None


# ──────────────────────────────────────────────────────────────────────────────
# Python：ast 解析 import，解析到 repo 內部模組才算邊
# ──────────────────────────────────────────────────────────────────────────────


def _py_module_index(rel_paths: list[str]) -> dict[str, str]:
    """建「dotted 模組名 → 相對路徑」索引（pkg/__init__.py 登記為 pkg）。"""
    index: dict[str, str] = {}
    for rel in rel_paths:
        if PurePosixPath(rel).suffix.lower() in _PY_EXTS:
            index.setdefault(_module_label(rel), rel)
    return index


def _resolve_py(dotted: str, index: dict[str, str]) -> str | None:
    """dotted 名字最長前綴比對：from models import Book → 先試 models.Book 再試 models。"""
    parts = dotted.split(".")
    while parts:
        hit = index.get(".".join(parts))
        if hit is not None:
            return hit
        parts.pop()
    return None


def _resolve_py_absolute(
    dotted: str, index: dict[str, str], pkg_parts: list[str]
) -> str | None:
    """絕對 import 的解析：先從掃描根找，沒中再從檔案所在資料夾逐層往上掛前綴重試。

    白話：很多專案的 import 根不是 repo 根——例如 src/ layout，或腳本
    直接在自己的資料夾裡執行（Python 會把腳本所在資料夾放進 sys.path）。
    只用「掃描根」當基準會整批漏邊，所以根找不到時，改以檔案自己的
    資料夾為基準（由近到遠）再試一次；有中才算邊，沒中誠實放棄。
    """
    hit = _resolve_py(dotted, index)
    if hit is not None:
        return hit
    for depth in range(len(pkg_parts), 0, -1):
        prefixed = ".".join([*pkg_parts[:depth], dotted])
        hit = _resolve_py(prefixed, index)
        if hit is not None:
            return hit
    return None


def _py_import_targets(tree: ast.AST, self_rel: str, index: dict[str, str]) -> set[str]:
    """從一棵語法樹抽出「這個檔案依賴的 repo 內部檔案」集合（外部套件自然落空）。"""
    targets: set[str] = set()
    # 檔案所在資料夾就是它的套件（相對匯入的基準）
    pkg_parts = list(PurePosixPath(self_rel).parent.parts)

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                hit = _resolve_py_absolute(alias.name, index, pkg_parts)
                if hit is not None:
                    targets.add(hit)
        elif isinstance(node, ast.ImportFrom):
            if node.level == 0:
                stem = node.module or ""
            else:
                # 相對匯入：level=1 同套件、level=2 往上一層……超出 repo 就放棄
                up = node.level - 1
                if up > len(pkg_parts):
                    continue
                base = pkg_parts[: len(pkg_parts) - up]
                stem = ".".join([*base, node.module] if node.module else base)
            for alias in node.names:
                dotted = f"{stem}.{alias.name}" if stem else alias.name
                if node.level == 0:
                    # 絕對匯入才需要「掛資料夾前綴」的重試；相對匯入已錨定好
                    hit = _resolve_py_absolute(dotted, index, pkg_parts)
                else:
                    hit = _resolve_py(dotted, index)
                if hit is not None:
                    targets.add(hit)

    targets.discard(self_rel)  # 不畫自己指自己
    return targets


# ──────────────────────────────────────────────────────────────────────────────
# JS/TS：regex 收相對匯入，補副檔名／index 檔解析到實際檔案才算邊
# ──────────────────────────────────────────────────────────────────────────────


def _js_import_specs(text: str) -> list[str]:
    """收出所有字面匯入字串，只留 repo 內部相對路徑（. 開頭）。"""
    specs: list[str] = []
    for pattern in _JS_IMPORT_PATTERNS:
        specs.extend(pattern.findall(text))
    return [s for s in specs if s.startswith(".")]


def _resolve_js(spec: str, self_rel: str, js_files: set[str]) -> str | None:
    """把 './x' 解析成掃到的實際檔案：原樣 → 補副檔名 → 補 /index.*；都沒有就放棄。"""
    here = PurePosixPath(self_rel).parent.as_posix()
    base = posixpath.normpath(posixpath.join(here, spec))
    if base.startswith(".."):
        return None  # 逃出 repo 範圍 → 視為外部，忽略

    candidates: list[str] = []
    if PurePosixPath(base).suffix.lower() in _JS_EXTS:
        candidates.append(base)
    candidates.extend(base + ext for ext in _JS_EXTS)
    candidates.extend(posixpath.join(base, "index" + ext) for ext in _JS_EXTS)

    for cand in candidates:
        if cand in js_files:
            return cand
    return None


# ──────────────────────────────────────────────────────────────────────────────
# 公開 API：掃描與輸出
# ──────────────────────────────────────────────────────────────────────────────


def scan_repo(root: Path | str) -> dict:
    """唯讀掃描 repo，回傳種子依賴圖 dict。

    Returns:
        {"nodes": [{"id", "path"}...]（依 id 排序）,
         "edges": [{"from", "to"}...]（依 (from, to) 排序、去重）,
         "confidence": "guessed",
         "warnings": [str...]}
    """
    root = Path(root)
    warnings: list[str] = []
    rel_paths = _iter_code_files(root)

    if not rel_paths:
        return {
            "nodes": [],
            "edges": [],
            "confidence": "guessed",
            "warnings": ["找不到可掃的程式碼（repo 內沒有 Python 或 JS/TS 檔）"],
        }

    ids = _assign_ids(rel_paths, warnings)
    py_index = _py_module_index(rel_paths)
    js_files = {r for r in rel_paths if PurePosixPath(r).suffix.lower() in _JS_EXTS}

    edge_set: set[tuple[str, str]] = set()
    for rel in rel_paths:
        text = _read_text(root / rel, rel, warnings)
        if text is None:
            continue

        if PurePosixPath(rel).suffix.lower() in _PY_EXTS:
            try:
                tree = ast.parse(text)
            except (SyntaxError, ValueError):
                warnings.append(f"Python 語法解析失敗，略過：{rel}")
                continue
            targets = _py_import_targets(tree, rel, py_index)
        else:
            targets = {
                resolved
                for spec in _js_import_specs(text)
                if (resolved := _resolve_js(spec, rel, js_files)) is not None
                and resolved != rel
            }

        for target in targets:
            edge_set.add((ids[rel], ids[target]))

    nodes = sorted(
        ({"id": ids[rel], "path": rel} for rel in rel_paths), key=lambda n: n["id"]
    )
    edges = [{"from": a, "to": b} for a, b in sorted(edge_set)]
    return {"nodes": nodes, "edges": edges, "confidence": "guessed", "warnings": warnings}


def to_mmd(result: dict) -> str:
    """把掃描結果轉成 flowchart 草稿；首行必為「推測」註解（PLAN C-19）。"""
    lines = [_MMD_HEADER]
    for w in result["warnings"]:
        # warning 收進 %% 註解：渲染時看不見、原始檔裡誠實留痕（單行，去換行保險）
        lines.append(f"%% warning: {w}".replace("\n", " "))
    lines.append("flowchart TD")
    for n in result["nodes"]:
        label = _module_label(n["path"]).replace('"', "'")
        lines.append(f'  {n["id"]}["{label}"]')
    for e in result["edges"]:
        lines.append(f'  {e["from"]} --> {e["to"]}')
    return "\n".join(lines) + "\n"


# ──────────────────────────────────────────────────────────────────────────────
# CLI 進入點
# ──────────────────────────────────────────────────────────────────────────────


def _main(argv: list[str] | None = None) -> int:
    """CLI 主函式；回傳 exit code（0：完成；2：repo 路徑不存在）。"""
    # Windows 主控台 cp950 → 強制 UTF-8，中文與 JSON 才能正確輸出
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description="C-19 種子抽取：唯讀掃 repo 的 import 依賴，輸出標明「推測」的草稿"
    )
    parser.add_argument("repo", help="要掃描的 repo 路徑（唯讀，絕不寫入）")
    parser.add_argument(
        "--format",
        dest="fmt",
        choices=("json", "mmd"),
        default="json",
        help="輸出格式：json（預設）或 mmd（flowchart 草稿）",
    )
    args = parser.parse_args(argv)

    root = Path(args.repo)
    if not root.is_dir():
        print(f"repo 路徑不存在（或不是資料夾）：{args.repo}", file=sys.stderr)
        return 2

    result = scan_repo(root)
    if args.fmt == "json":
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(to_mmd(result), end="")
    return 0


if __name__ == "__main__":
    sys.exit(_main())
