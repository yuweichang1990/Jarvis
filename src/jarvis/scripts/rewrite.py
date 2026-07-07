"""C-16 format 反寫模組（rewrite）。

白話導讀
--------
使用者在圖上「亂畫」，前面的幾何對位器（C-15）已把墨水變成帶錨點手勢
（AnchoredGesture）：連線、寫字、圈選、劃掉，加上工具列來的版面指令（style）。
這支模組把手勢**確定性地**翻成 Mermaid 圖的編輯——不靠 LLM，同一份手勢
每次都改出同一張圖：

  - 連線（connect）→ 加一條邊；手勢帶文字就加 |標籤|。若這個方向早就有邊，
    就不重複畫：帶文字時只把標籤補到那條既有邊上，沒帶文字則原圖完全不動。
  - 寫字（label）  → 改節點顯示文字（id 不變），或設某條邊的標籤。
  - 圈選（group）  → 建一個 subgraph（名稱可選），把成員的定義歸進去。
  - 劃掉（delete） → 刪節點（連同相連的邊），或只刪某一條邊。
  - 版面（style）  → 語意級版面指令（2026-07-04 裁決 C）：主題色票（theme）、
    方向（direction）、節點間距（nodeSpacing）。值寫進 Mermaid 文字源——
    主題與間距落在圖首的 %%{init: ...}%% 行、方向落在 flowchart 標頭——
    所以可版控、重畫不丟；像素位置仍然不保存（ADR-2 不動）。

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
    body_has_init,
    esc_node,
    fresh_id,
    has_inline_def,
    has_standalone_def,
    init_data,
    make_init,
    parse,
    serialize,
    with_direction,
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
    elif kind == "style":
        # style 手勢沒有節點 id 欄位；property 由 schema 的 enum 把關，
        # value 走 _apply_style 的白名單（主題表／方向表／間距範圍）。
        pass


# ── 手勢改寫：connect（加一條邊）───────────────────────────────────────────────


def _apply_connect(diagram: Diagram, g: dict, clean_text: str | None) -> Diagram:
    raw = g.get("text")
    if raw is None:
        raw = clean_text
    cleaned = _clean(raw)
    from_id, to_id = g["from"], g["to"]

    # 這個方向（from→to）是不是早就有邊了？（不管線的樣式，只看方向）
    has_existing = any(
        e.left_id == from_id and e.right_id == to_id for e in all_edges(diagram.body)
    )
    if has_existing:
        if cleaned:
            # 帶文字：不重畫，只把標籤補到那條既有邊上
            new_body, _ = _label_edge(diagram.body, from_id, to_id, cleaned)
            return dataclasses.replace(diagram, body=tuple(new_body))
        # 沒帶文字：重畫一條已存在的邊等於什麼都沒做，原圖不動（冪等）
        return diagram

    edge = EdgeStmt(
        indent=diagram.base_indent,
        left_id=from_id,
        left_def=None,
        conn="-->",
        label=cleaned,
        right_id=to_id,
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


# ── 手勢改寫：style（語意級版面指令，2026-07-04 裁決 C）────────────────────────
# 白話：使用者調的是「設計語意」——整張圖的配色、要橫的還是直的、框距鬆緊——
# 不是某個框的像素座標。值寫進文字源（init 行／標頭 token），重畫不丟、可版控。

# 預設主題色票表：value（主題名）→ 完整 init 內容（theme＋themeVariables）。
# label 是錯誤訊息與確認問句用的中文名；色票用 Mermaid 的 base 主題加自訂變數。
_THEMES: dict[str, dict] = {
    # 預設：交還 Mermaid 原廠配色（themeVariables 留空＝拿掉先前的自訂色票）
    "default": {"label": "預設", "theme": "default", "themeVariables": {}},
    # 沉穩：低飽和藍灰，適合正式評審場合
    "calm": {
        "label": "沉穩",
        "theme": "base",
        "themeVariables": {
            "primaryColor": "#dbe4ee",
            "primaryTextColor": "#1f2a37",
            "primaryBorderColor": "#5b7c99",
            "lineColor": "#5b7c99",
            "secondaryColor": "#eef2f7",
            "tertiaryColor": "#f7f9fb",
        },
    },
    # 暖色：奶茶橘棕，適合輕鬆的腦力激盪氛圍
    "warm": {
        "label": "暖色",
        "theme": "base",
        "themeVariables": {
            "primaryColor": "#fdebd0",
            "primaryTextColor": "#5d4037",
            "primaryBorderColor": "#e59866",
            "lineColor": "#ca6f1e",
            "secondaryColor": "#fff3e0",
            "tertiaryColor": "#fffaf2",
        },
    },
    # 灰階：黑白灰，適合列印或高對比投影
    "mono": {
        "label": "灰階",
        "theme": "base",
        "themeVariables": {
            "primaryColor": "#e8e8e8",
            "primaryTextColor": "#1a1a1a",
            "primaryBorderColor": "#7a7a7a",
            "lineColor": "#555555",
            "secondaryColor": "#f2f2f2",
            "tertiaryColor": "#fafafa",
        },
    },
}

# 方向 token 白名單（Mermaid flowchart 的四個方向；TD 是 TB 的別名，不收）
_DIRECTIONS: tuple[str, ...] = ("LR", "TB", "RL", "BT")
_DIRECTION_LABELS: dict[str, str] = {
    "LR": "由左到右",
    "TB": "由上到下",
    "RL": "由右到左",
    "BT": "由下到上",
}

# 節點間距允許範圍（太小擠成一團、太大版面失控）；value 必須是純整數字串
_NODE_SPACING_MIN: int = 10
_NODE_SPACING_MAX: int = 200
_INT_RE = re.compile(r"^\d+$")


def _theme_menu() -> str:
    """可用主題的白話清單（給錯誤訊息用）。"""
    return "、".join(f"{name}（{info['label']}）" for name, info in _THEMES.items())


def _ensure_init_managed(diagram: Diagram) -> None:
    """圖上已有本層不代管的 init 設定 → 拒絕 style 手勢（fail-closed）。"""
    unmanaged_at_top = diagram.init is not None and not diagram.init.managed
    if unmanaged_at_top or body_has_init(diagram.body):
        raise RewriteError(
            "這張圖已有一行手寫的 init 設定（%%{init: ...}%%），內容或位置不是"
            "本工具代管的形式；為避免改壞你的設定，主題／方向／間距先不代改，"
            "請直接手動調整那一行"
        )


def _apply_style(diagram: Diagram, g: dict, clean_text: str | None) -> Diagram:
    """把一個 style 手勢確定性地寫進文字源（純函式、回傳新 Diagram）。

    value 不是自由文字、全部走白名單驗證（主題表／方向表／間距範圍），
    所以不需過清洗通道；clean_text 只為對齊 _DISPATCH 介面，未使用。
    """
    _ensure_init_managed(diagram)
    prop = g["property"]
    value = g["value"]

    if prop == "theme":
        if value not in _THEMES:
            raise RewriteError(f"沒有「{value}」這個主題；可用主題：{_theme_menu()}")
        theme = _THEMES[value]
        data = init_data(diagram.init)
        data.pop("themeVariables", None)  # 換主題＝整組換色票，舊變數不殘留
        data["theme"] = theme["theme"]
        if theme["themeVariables"]:
            data["themeVariables"] = dict(theme["themeVariables"])
        return dataclasses.replace(diagram, init=make_init(data))

    if prop == "direction":
        if value not in _DIRECTIONS:
            raise RewriteError(
                f"方向只能是 {'、'.join(_DIRECTIONS)} 四種，收到：{value!r}"
            )
        try:
            new_header = with_direction(diagram.header, value)
        except ValueError as exc:
            raise RewriteError(str(exc)) from exc
        return dataclasses.replace(diagram, header=new_header)

    # schema 已限 property ∈ {theme, direction, nodeSpacing}，走到這裡必是間距
    if not _INT_RE.match(value):
        raise RewriteError(
            f"節點間距要是 {_NODE_SPACING_MIN}–{_NODE_SPACING_MAX} 的整數，收到：{value!r}"
        )
    spacing = int(value)
    if not _NODE_SPACING_MIN <= spacing <= _NODE_SPACING_MAX:
        raise RewriteError(
            f"節點間距超出範圍（{_NODE_SPACING_MIN}–{_NODE_SPACING_MAX}）：{spacing}"
        )
    data = init_data(diagram.init)
    flowchart_cfg = dict(data.get("flowchart") or {})
    flowchart_cfg["nodeSpacing"] = spacing
    data["flowchart"] = flowchart_cfg
    return dataclasses.replace(diagram, init=make_init(data))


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
    if kind == "style":
        prop = g.get("property")
        value = str(g.get("value", ""))
        if prop == "theme":
            label = _THEMES.get(value, {}).get("label", value)
            return f"我理解成要把整張圖換成「{label}」主題配色，對嗎？"
        if prop == "direction":
            zh = _DIRECTION_LABELS.get(value, value)
            return f"我理解成要把整張圖的方向改成{zh}（{value}），對嗎？"
        if prop == "nodeSpacing":
            return f"我理解成要把框與框的間距調成 {value}，對嗎？"
    return "我不太確定你的意思，可以再說一次要改什麼嗎？"


# ── 對外主函式 ─────────────────────────────────────────────────────────────────

_DISPATCH = {
    "connect": _apply_connect,
    "label": _apply_label,
    "group": _apply_group,
    "delete": _apply_delete,
    "style": _apply_style,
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

    # ④ 依序套用手勢（皆為確定性、不可變轉換；style 只碰 init 行與標頭，
    #    與碰主體的四種手勢天然互不干擾，混批次時順序無關）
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
