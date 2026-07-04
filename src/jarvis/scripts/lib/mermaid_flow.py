"""flowchart／graph 的極簡「圖結構」層（供 C-16 反寫器與檢視器共用）。

白話：這支把一張 Mermaid flowchart 的文字，拆成「標頭＋一串語句（節點、邊、
子圖、原樣行）」的不可變結構，並能再組回文字。它只懂 flowchart／graph；其他
圖型（sequence、er…）一律 raise UnsupportedDiagramError（fail-closed，不硬猜）。

刻意薄：只做到「反寫四種手勢需要的解析與重組」，不是完整 Mermaid 解析器。
不認得的行一律當「原樣行」保留，寧可少改也不改壞。
"""
from __future__ import annotations

import re
from dataclasses import dataclass


class UnsupportedDiagramError(Exception):
    """圖型不是 flowchart／graph，本層不處理（fail-closed）。"""


# 預設縮排（偵測不到既有縮排時用）
_DEFAULT_INDENT: str = "    "

# 節點 id 允許的字元：非空白、非括號、非連線符相關字元
_ID_CHARS = r"[^\s\[\](){}<>|]+"

# flowchart／graph 的連線運算子（長的排前面，避免短的先吃掉）
_CONNECTORS: tuple[str, ...] = (
    "<-->",
    "-.->",
    "o--o",
    "x--x",
    "==>",
    "===",
    "-.-",
    "-->",
    "---",
    "--o",
    "--x",
)
_CONN_ALT = "|".join(re.escape(c) for c in sorted(_CONNECTORS, key=len, reverse=True))

# 邊的切分點：<空白><連線符>[|標籤|]<空白>。連線符前後要有空白，避免誤吃節點文字裡的破折號。
# 一行可能有多個候選切分點（例如標籤文字內剛好有空白包住的 -->），逐一嘗試，
# 取「切出來的左右端點括號與引號都成對」的第一個切分點，才算真的邊（見 _balanced）。
_CONN_SPLIT_RE = re.compile(
    r"\s+(?P<conn>" + _CONN_ALT + r")(?:\|(?P<label>[^|]*)\|)?\s+"
)

# 節點形狀的「開閉括號配對表」（長的排前面，避免短的先吃掉）。
# 白話：Mermaid 每種節點形狀都有固定的一組開閉括號，解析時必須整組比對、
# 序列化時整組還原。以前用「貪婪吃一串括號」的寫法，會把圓柱 [("x")] 拆成
# 開括號 [( ＋閉括號只剩 ]，標籤多含一個 )，再轉義就成了 #quot; 錯位破圖
# （易用性場次 6 #9 的產品級 bug）。
_SHAPE_PAIRS: tuple[tuple[str, str], ...] = (
    ("(((", ")))"),  # 雙圈（double circle）
    ("([", "])"),    # 體育場（stadium）
    ("[[", "]]"),    # 子程序（subroutine）
    ("[(", ")]"),    # 圓柱／資料庫（cylinder）
    ("((", "))"),    # 圓（circle）
    ("{{", "}}"),    # 六角形（hexagon）
    ("[", "]"),      # 方框（rectangle）
    ("(", ")"),      # 圓角框（rounded）
    ("{", "}"),      # 菱形（diamond）
    (">", "]"),      # 旗形（asymmetric）
)

# 節點定義的第一刀：先切出 id 與「形狀＋標籤」的剩餘字串（形狀交給 _SHAPE_PAIRS）
_NODE_SPLIT_RE = re.compile(r"^(?P<id>" + _ID_CHARS + r")(?P<rest>.+)$", re.DOTALL)

# 斜線形狀（平行四邊形／梯形：[/x/]、[\x\]、[/x\]、[\x/]）：本層不解析。
# 白話：這些形狀的「括號」含斜線，改寫時容易弄壞方向線，寧可整行原樣保留
# （fail-closed，不硬猜），也不要把它降級成方框。
_SLASH_SHAPE_RE = re.compile(r"^\[[/\\].*[/\\]\]$", re.DOTALL)

# 純 id（bare node，一行只有一個 id）
_BARE_ID_RE = re.compile(r"^" + _ID_CHARS + r"$")

# 需要原樣保留的指令行前綴
_DIRECTIVE_PREFIXES: tuple[str, ...] = (
    "style ",
    "classDef ",
    "class ",
    "linkStyle ",
    "click ",
    "direction ",
    "%%",
)


# ── 不可變資料結構（改寫一律回傳新物件）────────────────────────────────────────


@dataclass(frozen=True)
class NodeDef:
    """一個節點的定義：id 與形狀。open/close 為空字串代表 bare（無形狀）。"""

    id: str
    open: str  # 開括號串，例如 "[", "((", "(["
    text: str  # 標籤文字（已去掉外層引號）
    close: str  # 閉括號串，例如 "]", "))", "])"


@dataclass(frozen=True)
class NodeStmt:
    """獨立一行的節點定義。"""

    indent: str
    node: NodeDef


@dataclass(frozen=True)
class EdgeStmt:
    """一條邊；端點可帶行內節點定義（left_def/right_def 為 None 代表只寫 id）。"""

    indent: str
    left_id: str
    left_def: NodeDef | None
    conn: str
    label: str | None
    right_id: str
    right_def: NodeDef | None


@dataclass(frozen=True)
class SubgraphStmt:
    """一個 subgraph ... end 區塊；header_raw 為原樣的 subgraph 標頭行。"""

    indent: str
    header_raw: str
    body: tuple[object, ...]


@dataclass(frozen=True)
class RawStmt:
    """無法（或不需）結構化的行，原樣保留（空行、註解、style/classDef 等）。"""

    text: str


@dataclass(frozen=True)
class Diagram:
    """一張解析後的圖：標頭前的原樣行、標頭行、主體語句、偵測到的基準縮排。"""

    prefix: tuple[str, ...]
    header: str
    body: tuple[object, ...]
    base_indent: str


# ── 文字逃逸（讓任意標籤都能安全塞進 Mermaid 語法）──────────────────────────────


def esc_node(text: str) -> str:
    """節點標籤逃逸：換行→<br/>、雙引號→#quot;（標籤一律用雙引號包住）。"""
    out = text.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br/>")
    return out.replace('"', "#quot;")


def esc_edge(text: str) -> str:
    """邊標籤逃逸：換行→<br/>、豎線→#124;、雙引號→#quot;。"""
    out = text.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br/>")
    return out.replace("|", "#124;").replace('"', "#quot;")


def _strip_quotes(text: str) -> str:
    """去掉標籤外層成對的雙引號（Mermaid 常見寫法 ["..."]）。"""
    if len(text) >= 2 and text[0] == '"' and text[-1] == '"':
        return text[1:-1]
    return text


# ── 解析：mmd 字串 → Diagram ────────────────────────────────────────────────────


def parse(mmd: str) -> Diagram:
    """把 mmd 解析成 Diagram；非 flowchart／graph → UnsupportedDiagramError。"""
    lines = mmd.splitlines()
    prefix: list[str] = []
    header: str | None = None
    i = 0
    while i < len(lines):
        stripped = lines[i].strip()
        if stripped == "" or stripped.startswith("%%"):
            prefix.append(lines[i])
            i += 1
            continue
        if re.match(r"(?i)^(flowchart|graph)\b", stripped):
            header = stripped
            i += 1
            break
        # 第一個有意義的關鍵字不是 flowchart／graph → 不支援
        kind = stripped.split()[0] if stripped.split() else stripped
        raise UnsupportedDiagramError(f"只支援 flowchart／graph 圖，收到圖型：{kind}")

    if header is None:
        raise UnsupportedDiagramError("找不到 flowchart／graph 標頭（空圖或不支援的型別）")

    body, _ = _parse_block(lines, i, top_level=True)
    base_indent = _detect_indent(body)
    return Diagram(tuple(prefix), header, tuple(body), base_indent)


def _parse_block(
    lines: list[str], start: int, top_level: bool
) -> tuple[list[object], int]:
    """解析一段語句直到遇到 end（子圖）或檔尾（頂層）。回傳（語句串，下一行索引）。"""
    stmts: list[object] = []
    i = start
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if stripped == "end" and not top_level:
            return stmts, i + 1
        if re.match(r"(?i)^subgraph\b", stripped):
            indent = line[: len(line) - len(line.lstrip())]
            inner, j = _parse_block(lines, i + 1, top_level=False)
            stmts.append(SubgraphStmt(indent=indent, header_raw=stripped, body=tuple(inner)))
            i = j
            continue
        stmts.append(_classify(line))
        i += 1
    return stmts, i


def _classify(line: str) -> object:
    """把單行分類成 NodeStmt／EdgeStmt／RawStmt。"""
    stripped = line.strip()
    if stripped == "":
        return RawStmt(line)
    if stripped.startswith(_DIRECTIVE_PREFIXES) or stripped == "end":
        return RawStmt(line)

    indent = line[: len(line) - len(line.lstrip())]

    edge = _try_parse_edge(line)
    if edge is not None:
        return edge

    node = _try_parse_node_def(stripped)
    if node is not None:
        return NodeStmt(indent=indent, node=node)

    if _BARE_ID_RE.match(stripped):
        return NodeStmt(indent=indent, node=NodeDef(stripped, "", "", ""))

    return RawStmt(line)


def _try_parse_node_def(text: str) -> NodeDef | None:
    """把 'id["文字"]'、'id[("文字")]' 之類的節點定義解析成 NodeDef；不符回 None。

    形狀括號用 _SHAPE_PAIRS 整組比對（長的先試），確保圓柱 [( )]、體育場 ([ ])
    這類複合括號不會被拆錯位；斜線形狀（[/x/] 等）刻意不解析、原樣保留。
    """
    m = _NODE_SPLIT_RE.match(text)
    if m is None:
        return None
    rest = m.group("rest")
    if _SLASH_SHAPE_RE.match(rest):
        return None  # 斜線形狀不動，整行交回 RawStmt 原樣保留
    for open_br, close_br in _SHAPE_PAIRS:
        if (
            len(rest) >= len(open_br) + len(close_br)
            and rest.startswith(open_br)
            and rest.endswith(close_br)
        ):
            inner = rest[len(open_br) : len(rest) - len(close_br)]
            return NodeDef(
                id=m.group("id"),
                open=open_br,
                text=_strip_quotes(inner),
                close=close_br,
            )
    return None


def _parse_endpoint(text: str) -> tuple[str, NodeDef | None]:
    """解析邊的一端：可能是 'id' 或 'id["文字"]'。"""
    node = _try_parse_node_def(text.strip())
    if node is not None:
        return node.id, node
    return text.strip(), None


def _balanced(text: str) -> bool:
    """端點字串的括號成對、雙引號成雙。

    用來排除「把節點標籤『文字內』的連線符誤判成邊」：例如標準節點定義
    `A["登入 --> 首頁"]`，若在內部的 ` --> ` 切開，左端會變成 `A["登入`——括號與
    引號都沒收尾（不成對），據此判定這不是真正的切分點。真正的行內定義邊
    `Goal["目標"] --> Intent["意圖"]` 在真連線符切開後左右端都成對，才算數。
    """
    stack: list[str] = []
    pairs = {"]": "[", ")": "(", "}": "{"}
    in_quote = False
    for ch in text:
        if ch == '"':
            in_quote = not in_quote
            continue
        if in_quote:
            continue
        if ch in "[({":
            stack.append(ch)
        elif ch in "])}":
            if not stack or stack[-1] != pairs[ch]:
                return False
            stack.pop()
    return not stack and not in_quote


def _endpoint_ok(text: str) -> bool:
    """端點字串是否「看起來完整」：括號引號成對，或整段本身就是合法節點定義。

    旗形節點 `F>"旗"]` 的括號天生只有右半邊，_balanced 會誤判成不成對；
    所以再給一次「整段能解析成節點定義」的機會（形狀表裡有 > … ] 這組）。
    """
    return _balanced(text) or _try_parse_node_def(text) is not None


def _try_parse_edge(line: str) -> EdgeStmt | None:
    """把一行解析成 EdgeStmt；不是邊回 None。

    逐一嘗試每個候選切分點（連線符），取第一個「左右端點都完整」的切法
    （見 _endpoint_ok）。這樣節點標籤文字裡剛好含空白包住的連線符
    （如 `A["登入 --> 首頁"]`）不會被誤切成邊——那種切法左端不成對，會被跳過。
    """
    body = line.strip()
    indent = line[: len(line) - len(line.lstrip())]
    for m in _CONN_SPLIT_RE.finditer(body):
        left = body[: m.start()].strip()
        right = body[m.end() :].strip()
        if not left or not right:
            continue
        if not _endpoint_ok(left) or not _endpoint_ok(right):
            continue
        left_id, left_def = _parse_endpoint(left)
        right_id, right_def = _parse_endpoint(right)
        label = m.group("label")
        if label is not None:
            label = _strip_quotes(label)
        return EdgeStmt(
            indent=indent,
            left_id=left_id,
            left_def=left_def,
            conn=m.group("conn"),
            label=label,
            right_id=right_id,
            right_def=right_def,
        )
    return None


def _detect_indent(body: list[object]) -> str:
    """從主體語句抓一個既有縮排當基準；抓不到用預設。

    先看頂層的節點／邊縮排（最能代表整張圖的縮排風格），沒有再往子圖裡找。
    """
    for s in body:
        if isinstance(s, (NodeStmt, EdgeStmt)) and s.indent:
            return s.indent
    for s in body:
        if isinstance(s, SubgraphStmt):
            inner = _detect_indent(list(s.body))
            if inner != _DEFAULT_INDENT:
                return inner
    return _DEFAULT_INDENT


# ── 序列化：Diagram → mmd 字串 ─────────────────────────────────────────────────


def serialize(d: Diagram) -> str:
    out: list[str] = list(d.prefix)
    out.append(d.header)
    for s in d.body:
        out.append(render_stmt(s))
    return "\n".join(out) + "\n"


def render_stmt(s: object) -> str:
    if isinstance(s, NodeStmt):
        return s.indent + render_node(s.node.id, s.node)
    if isinstance(s, EdgeStmt):
        return render_edge(s)
    if isinstance(s, SubgraphStmt):
        return _render_subgraph(s)
    if isinstance(s, RawStmt):
        return s.text
    raise AssertionError(f"未知語句型別：{type(s)!r}")


def render_node(node_id: str, node: NodeDef | None) -> str:
    """把節點端點渲染成字串；bare（無形狀）就只印 id。"""
    if node is None or node.open == "":
        return node_id
    return f'{node_id}{node.open}"{esc_node(node.text)}"{node.close}'


def render_edge(e: EdgeStmt) -> str:
    left = render_node(e.left_id, e.left_def)
    right = render_node(e.right_id, e.right_def)
    label = f'|"{esc_edge(e.label)}"|' if e.label else ""
    return f"{e.indent}{left} {e.conn}{label} {right}"


def _render_subgraph(sg: SubgraphStmt) -> str:
    lines = [sg.indent + sg.header_raw]
    for s in sg.body:
        lines.append(render_stmt(s))
    lines.append(sg.indent + "end")
    return "\n".join(lines)


# ── 樹走訪工具（只讀查詢；改寫在 rewrite.py）─────────────────────────────────────


def all_edges(stmts: tuple[object, ...] | list[object]) -> list[EdgeStmt]:
    """收集全樹（含子圖內）所有的邊。"""
    edges: list[EdgeStmt] = []
    for s in stmts:
        if isinstance(s, EdgeStmt):
            edges.append(s)
        elif isinstance(s, SubgraphStmt):
            edges.extend(all_edges(s.body))
    return edges


def has_standalone_def(stmts: tuple[object, ...] | list[object], node_id: str) -> bool:
    """全樹是否存在 node_id 的獨立定義行。"""
    for s in stmts:
        if isinstance(s, NodeStmt) and s.node.id == node_id:
            return True
        if isinstance(s, SubgraphStmt) and has_standalone_def(s.body, node_id):
            return True
    return False


def has_inline_def(stmts: tuple[object, ...] | list[object], node_id: str) -> bool:
    """全樹是否有邊在端點上就地定義了 node_id。"""
    for e in all_edges(stmts):
        if e.left_id == node_id and e.left_def is not None:
            return True
        if e.right_id == node_id and e.right_def is not None:
            return True
    return False


def collect_ids(stmts: tuple[object, ...] | list[object]) -> set[str]:
    """收集全樹用到的所有 id（節點、邊端點、子圖標頭 id）。"""
    ids: set[str] = set()
    for s in stmts:
        if isinstance(s, NodeStmt):
            ids.add(s.node.id)
        elif isinstance(s, EdgeStmt):
            ids.add(s.left_id)
            ids.add(s.right_id)
        elif isinstance(s, SubgraphStmt):
            m = re.match(r"(?i)^subgraph\s+(?P<id>" + _ID_CHARS + r")", s.header_raw)
            if m:
                ids.add(m.group("id"))
            ids |= collect_ids(s.body)
    return ids


def fresh_id(diagram: Diagram, prefix: str) -> str:
    """產生一個不與現有 id 相撞的 <prefix><n>（供新建子圖命名用）。"""
    used = collect_ids(diagram.body)
    n = 1
    while f"{prefix}{n}" in used:
        n += 1
    return f"{prefix}{n}"
