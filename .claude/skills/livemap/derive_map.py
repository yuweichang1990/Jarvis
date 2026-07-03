#!/usr/bin/env python3
"""
derive_map.py — 活地圖「結構掃描」引擎（第一階段：tree-sitter）

白話：這支程式做的是「便宜又準」的那一半——用 tree-sitter（把原始碼拆成語法樹的
成熟解析器）真的去剖析每個檔案，抓出骨架：有哪些套件、誰 import 誰、哪些檔案是
「入口（前門）」、每個模組開頭的說明（docstring）。它**不**做語意推斷（那是第二
階段交給 Claude 的事），只負責把事實攤平、整理成一份精簡摘要，餵給語意層。

輸出到 <out>/（預設為本檔旁的 viewer/data）：
  - map.json              結構地圖：nodes（套件）、edges（import 依賴）、stats
  - search-index.json     召喚用索引：套件 / 檔案
  - structural-digest.json 精簡摘要：套件角色提示、入口清單、各套件代表檔與 docstring、
                          依賴邊——這份是給第二階段「語意理解」當輸入的（體積要小）

用法：
  python derive_map.py <專案根目錄> [--out <輸出資料夾>]
只用標準函式庫 + tree-sitter。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from collections import defaultdict

try:
    import tomllib  # Python 3.11+
except Exception:
    tomllib = None

try:
    from tree_sitter import Language, Parser
    import tree_sitter_python as ts_python
    import tree_sitter_typescript as ts_typescript
    try:
        import tree_sitter_javascript as ts_javascript
    except Exception:
        ts_javascript = None
except Exception as exc:  # pragma: no cover
    sys.stderr.write(
        "需要 tree-sitter：請先執行\n"
        "  python -m pip install tree-sitter tree-sitter-python "
        "tree-sitter-typescript tree-sitter-javascript\n"
        f"原始錯誤：{exc}\n"
    )
    sys.exit(2)

PY_LANG = Language(ts_python.language())
TS_LANG = Language(ts_typescript.language_typescript())
TSX_LANG = Language(ts_typescript.language_tsx())
JS_LANG = Language(ts_javascript.language()) if ts_javascript else None

EXCLUDE_DIRS = {
    ".git", ".hg", ".svn", "node_modules", ".venv", "venv", "env",
    "__pycache__", ".mypy_cache", ".pytest_cache", ".ruff_cache",
    "dist", "build", ".next", ".turbo", ".cache", "coverage",
    ".idea", ".vscode", "site-packages", ".tox", "target", "vendor",
    ".gradle", ".terraform", "__snapshots__",
}
PY_EXT = {".py", ".pyi"}
TS_EXT = {".ts", ".tsx"}
JS_EXT = {".js", ".jsx", ".cjs", ".mjs"}
SRC_EXT = PY_EXT | TS_EXT | JS_EXT
MAX_BYTES = 4_000_000
MAX_SYMBOLS_PER_FILE = 24

# ── 入口（前門）偵測訊號 ─────────────────────────────────────────────────────
FRAMEWORK_HINTS = {
    "fastapi": "web", "flask": "web", "starlette": "web", "aiohttp": "web",
    "uvicorn": "web", "hypercorn": "web", "sanic": "web", "tornado": "web",
    "django": "web", "quart": "web", "click": "cli", "typer": "cli",
    "argparse": "cli", "mcp": "mcp", "grpc": "rpc", "celery": "worker",
}
ENTRY_NAME_HINTS = {
    "cli.py": "cli", "main.py": "main", "app.py": "app", "server.py": "server",
    "serve.py": "server", "__main__.py": "main", "run.py": "runner",
    "wsgi.py": "web", "asgi.py": "web", "manage.py": "cli",
}
RE_MAIN_GUARD = re.compile(r'if\s+__name__\s*==\s*[\'"]__main__[\'"]')
RE_DEF_MAIN = re.compile(r'^\s*(async\s+)?def\s+main\s*\(', re.M)
RE_DOCSTRING = re.compile(r'\s*[rubRUB]{0,2}("""|\'\'\')(.*?)\1', re.S)

# ── 角色提示（依名稱粗分；第二階段語意層可覆寫）──────────────────────────────
ROLE_RULES = [
    ("tests", ("test", "tests", "__tests__", "e2e", "spec", "conftest")),
    ("entry", ("cli", "main", "serve", "server", "run_", "app", "__main__", "bootstrap", "launcher")),
    ("gateway", ("gateway", "adapter", "relay", "proxy", "ingress", "transport", "acp", "api", "router", "route")),
    ("interface", ("web", "website", "ui", "tui", "frontend", "dashboard", "view")),
    ("service", ("agent", "service", "engine", "core", "handler", "controller", "plugin", "provider", "tool", "worker", "executor", "scheduler", "runner", "policy", "manager", "registry")),
    ("data", ("state", "store", "db", "database", "model", "models", "repository", "repo", "schema", "migration", "entity", "dao", "cache", "memory")),
    ("infra", ("config", "constant", "constants", "logging", "log", "util", "utils", "common", "settings", "env", "time", "metrics", "telemetry", "observability")),
    ("tooling", ("script", "scripts", "tools", "packaging", "cron", "docker", "nix", "datagen", "optional")),
]


def role_hint(nid: str) -> str:
    low = nid.lower()
    for role, keys in ROLE_RULES:
        for k in keys:
            if k in low:
                return role
    return "service"  # 預設視為服務/邏輯


def lang_for(ext: str):
    if ext in PY_EXT:
        return "python", PY_LANG
    if ext == ".tsx":
        return "typescript", TSX_LANG
    if ext == ".ts":
        return "typescript", TS_LANG
    if ext in JS_EXT:
        return "javascript", JS_LANG
    return None, None


def iter_source_files(root: str):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS and not d.startswith(".")]
        for fn in filenames:
            ext = os.path.splitext(fn)[1].lower()
            if ext in SRC_EXT:
                ap = os.path.join(dirpath, fn)
                rel = os.path.relpath(ap, root).replace("\\", "/")
                yield ap, rel.split("/")


def node_id_for(parts: list[str]) -> tuple[str, str]:
    if len(parts) == 1:
        return os.path.splitext(parts[0])[0], "module"
    return parts[0], "package"


def text(src: bytes, node) -> str:
    return src[node.start_byte:node.end_byte].decode("utf-8", "replace")


def first_segment(dotted: str) -> str:
    dotted = dotted.strip()
    for sep in (".", "/"):
        if sep in dotted:
            return dotted.split(sep)[0]
    return dotted


def module_docstring(s: str) -> str:
    m = RE_DOCSTRING.match(s)
    if not m:
        return ""
    body = m.group(2).strip().splitlines()
    return (body[0].strip() if body else "")[:160]


def detect_entry(s: str, filename: str, imports_top: set) -> list:
    sig = []
    if filename in ENTRY_NAME_HINTS:
        sig.append("name:" + ENTRY_NAME_HINTS[filename])
    elif filename.startswith("run_"):
        sig.append("name:runner")
    if RE_MAIN_GUARD.search(s):
        sig.append("__main__guard")
    if RE_DEF_MAIN.search(s):
        sig.append("def main()")
    for imp in imports_top:
        if imp in FRAMEWORK_HINTS:
            sig.append("framework:" + FRAMEWORK_HINTS[imp] + "(" + imp + ")")
    return sig


CANON_NAMES = {"name:cli", "name:main", "name:server", "name:app", "name:web"}


def strong_entry(signals: list, has_config: bool) -> bool:
    """只認『真正的架構入口』：官方指令、框架伺服器＋守衛、或正規命名＋守衛。
    一般 argparse 小工具（只有 def main + name:runner）不算。"""
    if has_config:
        return True
    guard = "__main__guard" in signals
    server = any(s.startswith(("framework:web", "framework:mcp", "framework:rpc")) for s in signals)
    canon = any(s in CANON_NAMES for s in signals)
    return guard and (server or canon)


def entry_kind_from(signals: list, has_config: bool) -> str:
    s = " ".join(signals)
    if "framework:web" in s:
        return "api"
    if "framework:mcp" in s:
        return "mcp"
    if "framework:rpc" in s:
        return "rpc"
    if "name:cli" in s or "name:main" in s or has_config:
        return "cli"
    return "entry"


def _imported_names(n, src: bytes, mod_end: int) -> list:
    """從 import_from_statement 撈出被匯入的名字（module_name 之後的那些）。"""
    names = []

    def collect(node):
        for ch in node.children:
            if ch.type == "dotted_name" and ch.start_byte > mod_end:
                names.append(text(src, ch))
            elif ch.type == "aliased_import":
                nm = ch.child_by_field_name("name")
                names.append(text(src, nm) if nm is not None else text(src, ch))
            elif ch.type == "wildcard_import":
                names.append("*")
            elif ch.type == "import_list":
                collect(ch)

    collect(n)
    return names[:12]


def extract_python(root_node, src: bytes):
    """回傳 (頂層 import 段集合, 符號, import 紀錄清單)。
    每筆 import 紀錄含被匯入的名字，用來在套件內部畫出帶語意的『檔案→檔案』連線。"""
    imports, symbols, records = set(), [], []

    def walk(n, depth=0):
        t = n.type
        if t == "import_statement":
            for ch in n.children:
                if ch.type in ("dotted_name", "aliased_import"):
                    dn = ch.child_by_field_name("name") if ch.type == "aliased_import" else ch
                    full = text(src, dn or ch)
                    seg = first_segment(full)
                    if seg:
                        imports.add(seg)
                        records.append({"kind": "abs", "module": full, "names": []})
        elif t == "import_from_statement":
            mod = n.child_by_field_name("module_name")
            if mod is not None:
                raw = text(src, mod)
                names = _imported_names(n, src, mod.end_byte)
                if raw.startswith("."):
                    level = len(raw) - len(raw.lstrip("."))
                    records.append({"kind": "rel", "level": level, "module": raw[level:], "names": names})
                else:
                    seg = first_segment(raw)
                    if seg:
                        imports.add(seg)
                        records.append({"kind": "abs", "module": raw, "names": names})
        elif t in ("function_definition", "class_definition") and depth <= 1:
            name = n.child_by_field_name("name")
            if name is not None:
                symbols.append((text(src, name),
                                "function" if t == "function_definition" else "class",
                                n.start_point[0] + 1))
        for ch in n.children:
            walk(ch, depth + 1)

    walk(root_node)
    return imports, symbols, records


def extract_ts(root_node, src: bytes, rel_parts: list, internal_names: set):
    imports, symbols = set(), []
    here_dir = "/".join(rel_parts[:-1])

    def resolve_rel(spec: str):
        if not (spec.startswith("./") or spec.startswith("../")):
            return None
        base = here_dir.split("/") if here_dir else []
        for part in spec.split("/"):
            if part in ("", "."):
                continue
            if part == "..":
                if base:
                    base.pop()
            else:
                base.append(part)
        return base[0] if base else None

    def walk(n, depth=0):
        t = n.type
        if t in ("import_statement", "export_statement"):
            srcnode = n.child_by_field_name("source")
            if srcnode is not None:
                seg = resolve_rel(text(src, srcnode).strip("'\"`"))
                if seg and seg in internal_names:
                    imports.add(seg)
        elif t in ("function_declaration", "class_declaration", "method_definition") and depth <= 2:
            name = n.child_by_field_name("name")
            if name is not None:
                symbols.append((text(src, name), "class" if "class" in t else "function",
                                n.start_point[0] + 1))
        for ch in n.children:
            walk(ch, depth + 1)

    walk(root_node)
    return imports, symbols, []


def read_config_scripts(root: str) -> list:
    """從 pyproject.toml / setup.py 撈出宣告的入口指令（console scripts）。"""
    scripts = []
    pp = os.path.join(root, "pyproject.toml")
    if tomllib and os.path.exists(pp):
        try:
            with open(pp, "rb") as f:
                data = tomllib.load(f)
            proj = data.get("project", {})
            for name, target in (proj.get("scripts", {}) or {}).items():
                scripts.append({"name": name, "target": str(target)})
            poetry = data.get("tool", {}).get("poetry", {})
            for name, target in (poetry.get("scripts", {}) or {}).items():
                scripts.append({"name": name, "target": str(target)})
        except Exception:
            pass
    return scripts[:40]


def build(root: str):
    root = os.path.abspath(root)
    parsers = {}

    def get_parser(language):
        if language not in parsers:
            parsers[language] = Parser(language)
        return parsers[language]

    files = list(iter_source_files(root))
    internal_names = {node_id_for(p)[0] for _a, p in files}

    nodes, edge_w, index_entries = {}, defaultdict(int), []
    parse_fail = parsed = 0

    t0 = time.time()
    for ap, parts in files:
        nid, kind = node_id_for(parts)
        rel = "/".join(parts)
        ext = os.path.splitext(parts[-1])[1].lower()
        language_name, language = lang_for(ext)
        node = nodes.setdefault(nid, {
            "id": nid, "label": nid, "kind": kind, "path": parts[0],
            "fileCount": 0, "loc": 0, "languages": defaultdict(int),
            "parseFail": 0, "files": [], "doc": "",
        })
        try:
            size = os.path.getsize(ap)
            with open(ap, "rb") as f:
                data = f.read()
        except OSError:
            continue
        loc = data.count(b"\n") + 1
        node["fileCount"] += 1
        node["loc"] += loc
        node["languages"][language_name or ext] += 1
        s = data.decode("utf-8", "replace")
        file_rec = {"path": rel, "loc": loc, "lang": language_name, "symbols": [],
                    "parsed": False, "doc": "", "entry": [], "imports": []}

        if language is not None and size <= MAX_BYTES:
            try:
                tree = get_parser(language).parse(data)
                if language_name == "python":
                    imps, syms, irecs = extract_python(tree.root_node, data)
                else:
                    imps, syms, irecs = extract_ts(tree.root_node, data, parts, internal_names)
                file_rec["imports"] = irecs
                for seg in imps:
                    if seg != nid and seg in internal_names:
                        edge_w[(nid, seg)] += 1
                for (sname, skind, sline) in syms[:MAX_SYMBOLS_PER_FILE]:
                    file_rec["symbols"].append({"name": sname, "kind": skind, "line": sline})
                file_rec["doc"] = module_docstring(s)
                file_rec["entry"] = detect_entry(s, parts[-1], imps)
                if file_rec["doc"] and not node["doc"]:
                    node["doc"] = file_rec["doc"]
                file_rec["parsed"] = True
                parsed += 1
            except Exception:
                node["parseFail"] += 1
                parse_fail += 1
        node["files"].append(file_rec)

    # ── 收尾 ──
    config_scripts = read_config_scripts(root)
    config_modules = {s["target"].split(":")[0].split(".")[0] for s in config_scripts}

    # 全專案模組索引：dotted 模組名 → 檔案相對路徑（給套件內部細粒度連線用）
    module_index = {}
    for n in nodes.values():
        for f in n["files"]:
            if f["lang"] == "python":
                p = f["path"]
                mod = p[:-3] if p.endswith(".py") else (p[:-4] if p.endswith(".pyi") else p)
                mod = mod.replace("/", ".")
                if mod.endswith(".__init__"):
                    mod = mod[:-9]
                module_index[mod] = p

    def resolve_module(dotted: str):
        parts = dotted.split(".")
        while parts:
            cand = ".".join(parts)
            if cand in module_index:
                return module_index[cand]
            parts = parts[:-1]
        return None

    def internal_graph(nid: str, files: list, cap: int = 40):
        sel = files[:cap]
        sel_paths = {f["path"] for f in sel}
        emap = {}  # (from, to) -> set(被匯入的名字)
        for f in sel:
            dirp = f["path"].split("/")[:-1]
            for rec in f.get("imports", []):
                if rec.get("kind") == "abs":
                    t = resolve_module(rec["module"])
                else:
                    base = dirp[:len(dirp) - (rec.get("level", 1) - 1)] if rec.get("level", 1) >= 1 else dirp
                    full = ".".join(base) + (("." + rec["module"]) if rec.get("module") else "")
                    t = resolve_module(full.strip("."))
                if t and t in sel_paths and t != f["path"]:
                    emap.setdefault((f["path"], t), set()).update(rec.get("names") or [])
        edges = [{"from": a, "to": b, "names": sorted(nm)[:8]} for (a, b), nm in emap.items()]
        ifiles = [{"id": f["path"], "label": f["path"].split("/")[-1], "loc": f["loc"],
                   "subdir": "/".join(f["path"].split("/")[1:-1]),
                   "defs": [s["name"] for s in f["symbols"][:8]], "parsed": f["parsed"]} for f in sel]
        return {"files": ifiles, "edges": edges, "shown": len(sel), "total": len(files)}

    node_list, digest_packages, entry_points = [], [], []
    for nid, n in nodes.items():
        n["languages"] = dict(n["languages"])
        n["files"].sort(key=lambda f: -f["loc"])
        top_files = [f["path"].split("/")[-1] for f in n["files"][:3]]
        main_lang = max(n["languages"], key=n["languages"].get) if n["languages"] else "?"
        n["summary"] = f"{n['fileCount']} 檔・{n['loc']} 行・主要 {main_lang}；含 " + "、".join(top_files)
        n["role"] = role_hint(nid)
        n["area"] = "tests" if n["role"] == "tests" else n["role"]
        n["parseStatus"] = "ok" if n["parseFail"] == 0 else ("partial" if n["parseFail"] < n["fileCount"] else "unknown")

        # 入口收集：只認「強入口」（真正的前門），避免每個含小腳本的套件都被誤標
        has_config = nid in config_modules
        strong_files = [f for f in n["files"] if strong_entry(f["entry"], False)]
        n["isEntry"] = (bool(strong_files) or has_config) and n["role"] != "tests"
        all_sigs = [s for f in strong_files for s in f["entry"]]
        n["entryKind"] = entry_kind_from(all_sigs, has_config) if n["isEntry"] else None
        for f in strong_files:
            entry_points.append({"module": nid, "file": f["path"], "signals": f["entry"], "doc": f["doc"]})
        if has_config and not strong_files:
            entry_points.append({"module": nid, "file": "(pyproject script)", "signals": ["config-script"], "doc": n["doc"]})

        # 索引
        index_entries.append({"type": "package", "id": nid, "label": nid, "nodeId": nid,
                              "path": n["path"], "area": n["area"], "role": n["role"], "hint": n["summary"]})
        for f in n["files"]:
            index_entries.append({"type": "file", "id": f["path"], "label": f["path"].split("/")[-1],
                                  "nodeId": nid, "path": f["path"], "hint": f"{f['loc']} 行"})

        # 精簡摘要（給語意層）：每套件取代表檔（最大幾個＋有 docstring/入口的優先）
        rep = sorted(n["files"], key=lambda f: (-(len(f["entry"]) > 0), -bool(f["doc"]), -f["loc"]))[:6]
        digest_packages.append({
            "id": nid, "roleHint": n["role"], "isEntry": n["isEntry"], "entryKind": n["entryKind"],
            "fileCount": n["fileCount"], "loc": n["loc"], "langs": n["languages"], "doc": n["doc"],
            "topFiles": [{"path": f["path"], "loc": f["loc"], "doc": f["doc"],
                          "entry": f["entry"], "defs": [sy["name"] for sy in f["symbols"][:8]]} for f in rep],
        })

        n["fileList"] = [{"path": f["path"], "loc": f["loc"], "parsed": f["parsed"]} for f in n["files"][:200]]
        n["internal"] = internal_graph(nid, n["files"])  # 套件內部檔案層（C4 鑽入用）
        del n["files"]
        node_list.append(n)

    node_list.sort(key=lambda n: -n["loc"])
    by_id = {n["id"]: n for n in node_list}
    edges = [{"from": a, "to": b, "weight": w, "kind": "import"} for (a, b), w in edge_w.items()]
    edges.sort(key=lambda e: -e["weight"])
    # 把依賴邊塞回 digest 套件（只留前 12 重）
    out_map = defaultdict(list)
    for e in edges:
        out_map[e["from"]].append({"to": e["to"], "weight": e["weight"]})
    for dp in digest_packages:
        dp["dependsOn"] = out_map.get(dp["id"], [])[:12]

    elapsed = round(time.time() - t0, 2)
    project_name = os.path.basename(root.rstrip("/\\")) or "project"
    project = {"name": project_name, "root": root, "fileCount": len(files),
               "parsedFiles": parsed, "parseFailFiles": parse_fail, "elapsedSec": elapsed}

    map_obj = {"project": project, "nodes": node_list, "edges": edges,
               "stats": {"nodes": len(node_list), "edges": len(edges), "indexEntries": len(index_entries)}}
    index_obj = {"project": project_name, "count": len(index_entries), "entries": index_entries}
    digest_obj = {
        "project": project,
        "entryPoints": sorted(entry_points, key=lambda e: -len(e["signals"])),
        "configScripts": config_scripts,
        "packages": sorted(digest_packages, key=lambda p: -p["loc"]),
        "note": "這是 tree-sitter 結構掃描的精簡摘要，供第二階段語意理解使用；roleHint 只是依名稱粗猜，可被語意層覆寫。",
    }
    return map_obj, index_obj, digest_obj


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="活地圖結構掃描引擎")
    ap.add_argument("root")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    out = args.out or os.path.join(os.path.dirname(os.path.abspath(__file__)), "viewer", "data")
    os.makedirs(out, exist_ok=True)
    if not os.path.isdir(args.root):
        sys.stderr.write(f"找不到專案目錄：{args.root}\n")
        sys.exit(1)

    map_obj, index_obj, digest_obj = build(args.root)
    for name, obj, compact in [("map.json", map_obj, False),
                               ("search-index.json", index_obj, True),
                               ("structural-digest.json", digest_obj, False)]:
        with open(os.path.join(out, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, indent=(None if compact else 1))
    with open(os.path.join(out, "focus.json"), "w", encoding="utf-8") as f:
        json.dump({"nodeId": None, "query": None, "ts": 0}, f)

    p = map_obj["project"]
    print(f"[livemap] {p['name']}：{p['fileCount']} 檔，解析 {p['parsedFiles']}、失敗 {p['parseFailFiles']}；"
          f"套件 {map_obj['stats']['nodes']}、依賴 {map_obj['stats']['edges']}、"
          f"入口 {len(digest_obj['entryPoints'])}、設定指令 {len(digest_obj['configScripts'])}，耗時 {p['elapsedSec']}s")
    print(f"[livemap] 輸出：{out}（map.json / search-index.json / structural-digest.json）")


if __name__ == "__main__":
    main()
