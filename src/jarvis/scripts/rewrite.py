"""C-16 format 反寫模組（rewrite）。

白話導讀
--------
使用者在圖上「亂畫」，前面的幾何對位器（C-15）已把墨水變成四種帶錨點手勢
（AnchoredGesture）：連線、寫字、圈選、劃掉。這支模組把手勢**確定性地**翻成
Mermaid 圖的編輯——不靠 LLM，同一份手勢每次都改出同一張圖：

  - 連線（connect）→ 加一條邊；手勢帶文字就加 |標籤|。
  - 寫字（label）  → 改節點顯示文字（id 不變），或設某條邊的標籤。
  - 圈選（group）  → 建一個 subgraph（名稱可選），把成員的定義歸進去。
  - 劃掉（delete） → 刪節點（連同相連的邊），或只刪某一條邊。

歧義先問（不變式 14）：任一手勢 confidence < 0.6 → 只回一句白話確認問句、
完全不動原圖，等使用者確認後（confidence 視為 1.0）再進來改。

安全（不變式 15）：手勢裡的 text／name 是「資料」不是「指令」，落圖前一律先過
清洗通道 sanitize()，清洗後的文字照用。

target 契約：節點 = 節點 id（例如 "App"）；邊 = "edge:<from>-><to>"（例如
"edge:App->Match"）。圖的解析／重組交給 lib.mermaid_flow（只支援 flowchart／graph）。

CLI 用法
--------
    python src/jarvis/scripts/rewrite.py --mmd <path> --gestures '<JSON>'
    python src/jarvis/scripts/rewrite.py --mmd <path> --gestures @<gestures.json>
    → stdout 輸出 {"new_mmd": ...} 或 {"question": ...}；手勢不合 schema／不支援
    圖型／語意拒絕 → exit 2；成功 → exit 0。
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import re
import sys
from pathlib import Path

from lib.mermaid_flow import (
    Diagram,
    EdgeStmt,
    NodeDef,
    NodeStmt,
    SubgraphStmt,
    UnsupportedDiagramError,
    all_edges,
    esc_node,
    fresh_id,
    has_inline_def,
    has_standalone_def,
    parse,
    serialize,
)
from lib.schema import SchemaValidationError, validate
from sanitize import sanitize

# UnsupportedDiagramError 由 mermaid_flow 定義並在此再匯出，保持對外介面單一。
__all__ = ["rewrite_mmd", "RewriteError", "UnsupportedDiagramError"]


class RewriteError(Exception):
    """手勢語意無法確定性執行（找不到對象、邊 target 格式錯等），拒絕改寫。"""


# 信心門檻：低於此值 → 先問不改（與 anchored-gesture schema、幾何設計對齊）
_CONFIDENCE_THRESHOLD: float = 0.6

# 邊 target 前綴
_EDGE_PREFIX: str = "edge:"


def _clean(text: str | None) -> str | None:
    """把不可信文字過清洗通道；None 進 None 出（不變式 15）。"""
    if text is None:
        return None
    return sanitize(text)["text"]


def _parse_edge_target(target: str) -> tuple[str, str]:
    """把 'edge:A->B' 拆成 (A, B)；格式錯 → RewriteError。"""
    rest = target[len(_EDGE_PREFIX):]
    if "->" not in rest:
        raise RewriteError(f"邊 target 格式錯：{target!r}（應為 'edge:<from>-><to>'）")
    a, b = rest.split("->", 1)
    a, b = a.strip(), b.strip()
    if not a or not b:
        raise RewriteError(f"邊 target 端點不可為空：{target!r}")
    return a, b


# 節點 id 白名單：id 是「語法位置」不是「資料」，清洗通道管不到它，
# 所以用格式驗證擋注入（含空白／換行／mermaid 語法字元的 id 一律拒絕）
_NODE_ID_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$")


def _check_node_id(node_id: str, role: str) -> None:
    """節點 id 不合白名單格式 → RewriteError（fail-closed，擋語法注入）。"""
    if not _NODE_ID_RE.match(node_id):
        raise RewriteError(f"{role} 的節點 id 格式不合法：{node_id!r}（僅允許英數、_、.、-）")


def _validate_gesture_ids(g: dict) -> None:
    """集中驗證手勢的所有 id 欄位；text／name 是資料走清洗通道，id 走這裡。"""
    kind = g["kind"]
    if kind == "connect":
        _check_node_id(g["from"], "connect.from")
        _check_node_id(g["to"], "connect.to")
    elif kind in ("label", "delete"):
        target = g["target"]
        if target.startswith(_EDGE_PREFIX):
            a, b = _parse_edge_target(target)
            _check_node_id(a, f"{kind}.target 邊起點")
            _check_node_id(b, f"{kind}.target 邊終點")
        else:
            _check_node_id(target, f"{kind}.target")
    elif kind == "group":
        for m in g["members"]:
            _check_node_id(m, "group.members")


# ── 手勢改寫：connect（加一條邊）───────────────────────────────────────────────


def _apply_connect(diagram: Diagram, g: dict, clean_text: str | None) -> Diagram:
    raw = g.get("text")
    if raw is None:
        raw = clean_text
    edge = EdgeStmt(
        indent=diagram.base_indent,
        left_id=g["from"],
        left_def=None,
        conn="-->",
        label=_clean(raw),
        right_id=g["to"],
        right_def=None,
    )
    return dataclasses.replace(diagram, body=diagram.body + (edge,))


# ── 手勢改寫：label（節點改字／邊設標籤）───────────────────────────────────────


def _with_text(node: NodeDef, text: str) -> NodeDef:
    """回傳把顯示文字換成 text 的新 NodeDef；bare 節點補上方框形狀。"""
    return NodeDef(node.id, node.open or "[", text, node.close or "]")


def _label_node(
    stmts: tuple[object, ...] | list[object], node_id: str, text: str
) -> tuple[list[object], bool]:
    """把所有 node_id 的定義（獨立行與行內）都改成新文字。回傳（新語句串，是否命中）。"""
    out: list[object] = []
    found = False
    for s in stmts:
        if isinstance(s, NodeStmt) and s.node.id == node_id:
            out.append(NodeStmt(s.indent, _with_text(s.node, text)))
            found = True
        elif isinstance(s, EdgeStmt) and (
            (s.left_id == node_id and s.left_def is not None)
            or (s.right_id == node_id and s.right_def is not None)
        ):
            e = s
            if s.left_id == node_id and s.left_def is not None:
                e = dataclasses.replace(e, left_def=_with_text(s.left_def, text))
            if s.right_id == node_id and s.right_def is not None:
                e = dataclasses.replace(e, right_def=_with_text(e.right_def, text))
            out.append(e)
            found = True
        elif isinstance(s, SubgraphStmt):
            inner, f = _label_node(s.body, node_id, text)
            out.append(dataclasses.replace(s, body=tuple(inner)))
            found = found or f
        else:
            out.append(s)
    return out, found


def _label_edge(
    stmts: tuple[object, ...] | list[object], a: str, b: str, text: str
) -> tuple[list[object], bool]:
    out: list[object] = []
    found = False
    for s in stmts:
        if isinstance(s, EdgeStmt) and s.left_id == a and s.right_id == b:
            out.append(dataclasses.replace(s, label=text))
            found = True
        elif isinstance(s, SubgraphStmt):
            inner, f = _label_edge(s.body, a, b, text)
            out.append(dataclasses.replace(s, body=tuple(inner)))
            found = found or f
        else:
            out.append(s)
    return out, found


def _apply_label(diagram: Diagram, g: dict, clean_text: str | None) -> Diagram:
    target = g["target"]
    raw = g.get("text")
    if raw is None:
        raw = clean_text
    text = _clean(raw) or ""

    if target.startswith(_EDGE_PREFIX):
        a, b = _parse_edge_target(target)
        new_body, found = _label_edge(diagram.body, a, b, text)
        if not found:
            raise RewriteError(f"找不到要設標籤的邊：{a}->{b}")
        return dataclasses.replace(diagram, body=tuple(new_body))

    new_body, found = _label_node(diagram.body, target, text)
    if not found:
        new_body = list(new_body) + [
            NodeStmt(diagram.base_indent, NodeDef(target, "[", text, "]"))
        ]
    return dataclasses.replace(diagram, body=tuple(new_body))


# ── 手勢改寫：delete（刪邊／刪節點）────────────────────────────────────────────


def _remove_first_edge(
    stmts: tuple[object, ...] | list[object], a: str, b: str
) -> tuple[list[object], EdgeStmt | None]:
    out: list[object] = []
    removed: EdgeStmt | None = None
    for s in stmts:
        if removed is None and isinstance(s, EdgeStmt) and s.left_id == a and s.right_id == b:
            removed = s
            continue
        if isinstance(s, SubgraphStmt) and removed is None:
            inner, r = _remove_first_edge(s.body, a, b)
            out.append(dataclasses.replace(s, body=tuple(inner)))
            removed = r
        else:
            out.append(s)
    return out, removed


def _promote_lost_inline_defs(
    new_body: list[object], lost: list[tuple[str, NodeDef | None]], base_indent: str
) -> list[object]:
    """把因刪邊／刪節點而可能消失的行內定義，補成頂層獨立定義（保住其他節點）。"""
    result = list(new_body)
    seen: set[str] = set()
    for node_id, node_def in lost:
        if node_def is None or node_id in seen:
            continue
        if has_standalone_def(result, node_id) or has_inline_def(result, node_id):
            continue
        result.append(NodeStmt(base_indent, node_def))
        seen.add(node_id)
    return result


def _delete_edge(diagram: Diagram, a: str, b: str) -> Diagram:
    new_body, removed = _remove_first_edge(diagram.body, a, b)
    if removed is None:
        raise RewriteError(f"找不到要刪除的邊：{a}->{b}")
    lost = [(removed.left_id, removed.left_def), (removed.right_id, removed.right_def)]
    new_body = _promote_lost_inline_defs(new_body, lost, diagram.base_indent)
    return dataclasses.replace(diagram, body=tuple(new_body))


def _drop_node_and_edges(
    stmts: tuple[object, ...] | list[object], node_id: str
) -> list[object]:
    out: list[object] = []
    for s in stmts:
        if isinstance(s, NodeStmt) and s.node.id == node_id:
            continue
        if isinstance(s, EdgeStmt) and (s.left_id == node_id or s.right_id == node_id):
            continue
        if isinstance(s, SubgraphStmt):
            out.append(
                dataclasses.replace(s, body=tuple(_drop_node_and_edges(s.body, node_id)))
            )
        else:
            out.append(s)
    return out


def _delete_node(diagram: Diagram, node_id: str) -> Diagram:
    # 先蒐集會被刪掉的邊上、屬於「其他節點」的行內定義（避免連累它們消失）
    removed_edges = [
        e for e in all_edges(diagram.body) if e.left_id == node_id or e.right_id == node_id
    ]
    lost: list[tuple[str, NodeDef | None]] = []
    for e in removed_edges:
        if e.left_id != node_id:
            lost.append((e.left_id, e.left_def))
        if e.right_id != node_id:
            lost.append((e.right_id, e.right_def))

    new_body = _drop_node_and_edges(diagram.body, node_id)
    new_body = _promote_lost_inline_defs(new_body, lost, diagram.base_indent)
    return dataclasses.replace(diagram, body=tuple(new_body))


def _apply_delete(diagram: Diagram, g: dict, clean_text: str | None) -> Diagram:
    target = g["target"]
    if target.startswith(_EDGE_PREFIX):
        a, b = _parse_edge_target(target)
        return _delete_edge(diagram, a, b)
    return _delete_node(diagram, target)


# ── 手勢改寫：group（建 subgraph 並歸入成員）───────────────────────────────────


def _extract_standalone_defs(
    stmts: tuple[object, ...] | list[object], wanted: set[str], found: dict[str, NodeDef]
) -> list[object]:
    """把成員的獨立定義行從樹裡抽走（記到 found），回傳剩餘語句。"""
    out: list[object] = []
    for s in stmts:
        if isinstance(s, NodeStmt) and s.node.id in wanted:
            found.setdefault(s.node.id, s.node)
            continue  # 抽走
        if isinstance(s, SubgraphStmt):
            out.append(
                dataclasses.replace(
                    s, body=tuple(_extract_standalone_defs(s.body, wanted, found))
                )
            )
        else:
            out.append(s)
    return out


def _strip_inline_defs(
    stmts: tuple[object, ...] | list[object], wanted: set[str], found: dict[str, NodeDef]
) -> list[object]:
    """把成員在邊上的行內定義降級成純 id（記到 found），回傳新語句。"""
    out: list[object] = []
    for s in stmts:
        if isinstance(s, EdgeStmt):
            e = s
            if e.left_id in wanted and e.left_def is not None:
                found.setdefault(e.left_id, e.left_def)
                e = dataclasses.replace(e, left_def=None)
            if e.right_id in wanted and e.right_def is not None:
                found.setdefault(e.right_id, e.right_def)
                e = dataclasses.replace(e, right_def=None)
            out.append(e)
        elif isinstance(s, SubgraphStmt):
            out.append(
                dataclasses.replace(s, body=tuple(_strip_inline_defs(s.body, wanted, found)))
            )
        else:
            out.append(s)
    return out


def _apply_group(diagram: Diagram, g: dict, clean_text: str | None) -> Diagram:
    members: list[str] = list(g["members"])
    raw_name = g.get("name")
    if raw_name is None:
        raw_name = clean_text
    name = _clean(raw_name)

    found: dict[str, NodeDef] = {}
    body = _extract_standalone_defs(diagram.body, set(members), found)
    still_wanted = {m for m in members if m not in found}
    if still_wanted:
        body = _strip_inline_defs(body, still_wanted, found)

    # 依成員順序組出 subgraph 內的定義行；找不到定義的用 bare id
    member_stmts: list[object] = [
        NodeStmt(diagram.base_indent, found.get(m, NodeDef(m, "", "", ""))) for m in members
    ]

    sgid = fresh_id(diagram, "group")
    header = f'subgraph {sgid}["{esc_node(name)}"]' if name else f"subgraph {sgid}"
    subgraph = SubgraphStmt(indent="", header_raw=header, body=tuple(member_stmts))

    return dataclasses.replace(diagram, body=tuple(body) + (subgraph,))


# ── 歧義先問：組白話確認句 ─────────────────────────────────────────────────────


def _question_for(g: dict) -> str:
    """對一個低信心手勢，組一句「我理解成…，對嗎？」的白話確認句。"""
    kind = g.get("kind")
    if kind == "connect":
        return f"我理解成要從「{g.get('from')}」拉一條線連到「{g.get('to')}」，是這樣嗎？"
    if kind == "label":
        target = str(g.get("target", ""))
        text = g.get("text", "")
        if target.startswith(_EDGE_PREFIX):
            return f"我理解成要幫「{target[len(_EDGE_PREFIX):]}」這條線加上「{text}」標籤，對嗎？"
        return f"我理解成要把「{target}」的文字改成「{text}」，對嗎？"
    if kind == "group":
        members = "、".join(str(m) for m in g.get("members", []))
        name = g.get("name")
        if name:
            return f"我理解成要把「{members}」圈成一組、叫「{name}」，對嗎？"
        return f"我理解成要把「{members}」圈成一組，對嗎？"
    if kind == "delete":
        target = str(g.get("target", ""))
        if target.startswith(_EDGE_PREFIX):
            return f"我理解成要刪掉「{target[len(_EDGE_PREFIX):]}」這條線，對嗎？"
        return f"我理解成要刪掉「{target}」這個框（連同相連的線），對嗎？"
    return "我不太確定你的意思，可以再說一次要改什麼嗎？"


# ── 對外主函式 ─────────────────────────────────────────────────────────────────

_DISPATCH = {
    "connect": _apply_connect,
    "label": _apply_label,
    "group": _apply_group,
    "delete": _apply_delete,
}


def rewrite_mmd(
    current_mmd: str, gestures: list[dict], clean_text: str | None = None
) -> dict:
    """把手勢清單確定性地套到現有 mmd 上，回傳新圖或（歧義時）一句確認問句。

    Args:
        current_mmd: 現有的 .mmd 文字（必須是 flowchart／graph）。
        gestures:    AnchoredGesture 清單；每個先過 schema 驗證。
        clean_text:  選填；口述／覆蓋層已清洗的文字，供缺 text/name 的手勢當預設。

    Returns:
        {"new_mmd": str}  改寫成功。
        {"question": str} 有手勢 confidence < 0.6（歧義先問，完全不改）。

    Raises:
        SchemaValidationError: 任一手勢不合 anchored-gesture schema。
        UnsupportedDiagramError: current_mmd 不是 flowchart／graph。
        RewriteError: 手勢語意無法確定性執行（找不到對象、邊 target 格式錯）。
    """
    # ① 邊界驗證：每個手勢先過 schema，id 欄位再過白名單格式（fail-closed）
    for g in gestures:
        validate(g, "anchored-gesture")
        _validate_gesture_ids(g)

    # ② 圖型檢查：非 flowchart／graph 直接拒絕
    diagram = parse(current_mmd)

    # ③ 歧義先問：任一低信心 → 只回問句、完全不改
    for g in gestures:
        if float(g["confidence"]) < _CONFIDENCE_THRESHOLD:
            return {"question": _question_for(g)}

    # ④ 依序套用四種手勢（皆為確定性、不可變轉換）
    for g in gestures:
        diagram = _DISPATCH[g["kind"]](diagram, g, clean_text)

    return {"new_mmd": serialize(diagram)}


# ── CLI ────────────────────────────────────────────────────────────────────────


def _load_gestures(arg: str) -> list[dict]:
    """--gestures 的值：@檔名 讀檔，否則當 JSON 字串解析。

    讀檔一律用 utf-8-sig：PowerShell 的 Out-File -Encoding utf8 會在檔頭偷塞
    BOM（位元組順序記號），不剝掉 json.loads 會直接炸（易用性場次 6 #4）。
    """
    text = Path(arg[1:]).read_text(encoding="utf-8-sig") if arg.startswith("@") else arg
    data = json.loads(text)
    if not isinstance(data, list):
        raise ValueError("gestures 必須是 JSON 陣列")
    return data


def _main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows 主控台 cp950 → 強制 UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description="format 反寫器：把帶錨點手勢確定性地套到 flowchart .mmd 上（C-16）"
    )
    parser.add_argument("--mmd", required=True, help="要改寫的 .mmd 檔路徑")
    parser.add_argument(
        "--gestures", required=True, help="AnchoredGesture 陣列：JSON 字串，或 @<檔案路徑>"
    )
    args = parser.parse_args(argv)

    try:
        # utf-8-sig：剝掉 PowerShell 存檔常見的 BOM，否則 parse 會把
        # 「﻿flowchart」誤判成不支援的圖型（易用性場次 6 #4）
        current_mmd = Path(args.mmd).read_text(encoding="utf-8-sig")
    except OSError as exc:
        print(f"讀取 {args.mmd} 失敗：{exc}", file=sys.stderr)
        return 2

    try:
        gestures = _load_gestures(args.gestures)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"解析 gestures 失敗：{exc}", file=sys.stderr)
        return 2

    try:
        result = rewrite_mmd(current_mmd, gestures)
    except SchemaValidationError as exc:
        print(f"SchemaValidationError: {exc}", file=sys.stderr)
        return 2
    except UnsupportedDiagramError as exc:
        print(f"UnsupportedDiagramError: {exc}", file=sys.stderr)
        return 2
    except RewriteError as exc:
        print(f"RewriteError: {exc}", file=sys.stderr)
        return 2

    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(_main())
