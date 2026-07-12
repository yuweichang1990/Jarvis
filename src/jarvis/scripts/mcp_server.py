"""C-20 MCP stdio 伺服器——把 jarvis 封裝成 MCP（Model Context Protocol）工具箱。

白話導讀
--------
這支程式是一個「一行進、一行出」的小伺服器：宿主（例如 Claude Code 這類
會說 MCP 協定的程式）從標準輸入丟一行 JSON-RPC 請求，它就從標準輸出回一行
JSON 回應。標準輸出只走協定訊息，所有日誌一律走標準錯誤（stderr），這樣
宿主讀到的每一行都保證是協定內容。

它提供兩個工具（tool），全部是既有決定性模組的「接線」，不重寫任何邏輯：

  1. propose_diagram（主動提議＋兩段式串流，ADR-7）：
     快層——決定性路由器（router.route）選圖、讀妥該圖的 diagram-guides
     骨架（微秒級、決定性），立刻回一句「正在畫…（已選定：<中文名>）」
     ＋requestId，秒回、不等生成；選定的圖沒有骨架指南、或 dossier 路徑
     根本不可用時，在 ack「之前」就誠實回錯（fail-closed），絕不先承諾
     再默默毀約。慢層——背景執行緒經卷宗寫入器（dossier.write_dossier）
     落成草稿。兩個時間戳因此分離。

  2. continue_dialogue（決定性支架）：
     誠實定位——本伺服器沒有 LLM，它回的是「宿主 LLM 說話所需的決定性
     支架」：清洗旗標（flags）、目前階段（phase）、該階段的 StageGuide
     （goal／notGoals／hardRails／fallback），以及只有三軸成熟度全過
     決定性門檻（0.7，spec/08 §8.8）才附上的路由結果（routerResult）。
     問句本身由宿主 LLM 依支架生成，不在這裡。

  （原第三個工具 format_diagram「整理塗鴉」已隨反寫引擎於 T-31 退役——
   ADR-12 全形態一步到位：圖正本改場景 JSON，技能形態新產 .mmd 一律是
   草稿與匯出物，不再提供手勢反寫整理，見 spec/09 的 ADR-12 條目。）

協定行為（JSON-RPC 2.0，一行一則 JSON）：
  - initialize → 回顯客戶端 protocolVersion（沒給就用 "2024-11-05"）、
    capabilities: {tools: {}}、serverInfo {name: "jarvis", version: "0.1.0"}。
  - notifications/initialized → 通知，無回應。
  - tools/list → 兩個 tool，各附合法 JSON Schema inputSchema。
  - tools/call → 分派；未知 tool → JSON-RPC error（-32602）；
    參數不合 schema → isError:true 的 tool 結果（訊息含欄位路徑）。
  - 壞 JSON → -32700；未知 method → -32601；EOF → join 背景執行緒後優雅退出。

CLI 用法：
    python src/jarvis/scripts/mcp_server.py
    （由 MCP 宿主以 stdio 方式啟動；手動測試可用 echo 一行 JSON 餵進 stdin。）
"""
from __future__ import annotations

import json
import sys
import threading
import time
import traceback
import uuid
from pathlib import Path
from typing import Any, Callable

# 確保直接執行時（python mcp_server.py）能找到同層模組與 lib/
_SCRIPTS_DIR = Path(__file__).resolve().parent
if str(_SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPTS_DIR))

from lib.schema import SchemaValidationError, validate  # noqa: E402
from lib.asset_paths import find_assets_dir  # noqa: E402
from lib.error_copy import (  # noqa: E402  錯誤白話翻譯層（決策 2026-07-12）
    plain_schema_sentence,
    split_envelope,
    translate_json_decode_error,
)
from router import (  # noqa: E402
    NoRouteError,
    RouterRuleError,
    load_catalog_from_file,
    load_rules_from_file,
    route,
)
from sanitize import sanitize  # noqa: E402
from stage_guide import StageGuideNotFoundError, load_stage_guide  # noqa: E402
from dossier import DossierWriteError, write_dossier  # noqa: E402

# ─────────────────────────────────────────────────────────────────────────────
# 常數
# ─────────────────────────────────────────────────────────────────────────────

# 客戶端沒報 protocolVersion 時的預設值（MCP 基準版本）
_DEFAULT_PROTOCOL_VERSION = "2024-11-05"
_SERVER_INFO = {"name": "jarvis", "version": "0.1.0"}

# 意圖三軸成熟度的決定性門檻（spec/08 §8.8：預設 0.7，門檻判斷不靠 LLM）
_MATURITY_GATE = 0.7

# 兩段式的交棒延遲（秒）：背景執行緒先讓一小步，保證「快層 ack 先送達、
# 慢層生成後落盤」兩個時間戳可觀察地分離（ADR-7 的驗收條件）
_HANDOFF_DELAY_SECONDS = 0.2

# EOF 收場時等每條背景執行緒收尾的上限（秒）；超過如實記 stderr，不假裝乾淨
_JOIN_TIMEOUT_SECONDS = 30.0

# 卷宗寫入的全域鎖：write_dossier 對 .design/diagrams.json 與 README.md 是
# 「先讀再寫」的非執行緒安全操作——並發 propose 的多條背景執行緒同時寫同一
# 卷宗會把 manifest 寫壞（實測會出現半截 JSON）。本伺服器內所有 write_dossier
# 呼叫一律先拿這把鎖，序列化落盤（單一全域鎖：簡單、正確；此規模不需要每卷宗一把鎖）。
_DOSSIER_WRITE_LOCK = threading.Lock()

# 資料路徑（與 router.py 同一套預設；T-04 起兩形態共用資產搬到 assets/，
# 相對層數隨執行位置而異，用 find_assets_dir 往上搜尋，不寫死層數）
_ASSETS_DIR = find_assets_dir(_SCRIPTS_DIR)
_RULES_PATH = _ASSETS_DIR / "router-rules.json"
_CATALOG_PATH = _ASSETS_DIR / "catalog.json"
_GUIDES_DIR = _ASSETS_DIR / "diagram-guides"


def _log(message: str) -> None:
    """日誌一律走 stderr——stdout 只保留給協定訊息。"""
    print(f"[jarvis-mcp] {message}", file=sys.stderr, flush=True)


# ─────────────────────────────────────────────────────────────────────────────
# 兩個 tool 的宣告（tools/list 直接回這張表；tools/call 依同一張表驗參數）
# ─────────────────────────────────────────────────────────────────────────────

_TOOLS: dict[str, dict] = {
    "propose_diagram": {
        "description": (
            "主動提議畫圖（兩段式串流，ADR-7）：決定性路由器立刻選定圖、"
            "讀妥 diagram-guides 骨架後回 ack（「正在畫…（已選定：<中文名>）」"
            "＋requestId），骨架草稿由背景執行緒經卷宗寫入器落盤；選定的圖"
            "沒有骨架指南（如對談生成的橋接圖）→ 在 ack 之前誠實回錯。"
        ),
        "inputSchema": {
            "type": "object",
            "required": ["dossier", "signal"],
            "additionalProperties": False,
            "properties": {
                "dossier": {
                    "type": "string",
                    "minLength": 1,
                    "description": "卷宗根目錄路徑",
                },
                "signal": {
                    "type": "object",
                    "description": "感知層結構化訊號（session schema：phase／intentCategory／axisMaturity）",
                },
            },
        },
    },
    "continue_dialogue": {
        "description": (
            "回傳宿主 LLM 說話所需的決定性支架（誠實定位：本伺服器沒有 LLM）："
            "userText 先過清洗通道拿 flags，再附目前 phase、該階段 StageGuide"
            "（goal／notGoals／hardRails／fallback），三軸成熟度全過門檻（0.7）"
            "才附決定性選圖結果 routerResult。"
        ),
        "inputSchema": {
            "type": "object",
            "required": ["dossier", "userText"],
            "additionalProperties": False,
            "properties": {
                "dossier": {
                    "type": "string",
                    "minLength": 1,
                    "description": "卷宗根目錄路徑（讀 .design/session.json）",
                },
                "userText": {
                    "type": "string",
                    "description": "使用者這一輪說的話（不可信文字，先過清洗通道）",
                },
            },
        },
    },
}


# ─────────────────────────────────────────────────────────────────────────────
# 參數驗證：直接照 _TOOLS 的 inputSchema 檢查（標準庫自寫的最小子集驗證器，
# 支援本檔用到的 object／string／array／required／minLength／additionalProperties）
# ─────────────────────────────────────────────────────────────────────────────

_TYPE_CHECKS: dict[str, tuple] = {
    "object": (dict,),
    "string": (str,),
    "array": (list,),
    "number": (int, float),
}


def _first_schema_violation(value: Any, schema: dict, path: str) -> str | None:
    """回傳第一個違規的白話訊息（含欄位路徑）；全過回 None。

    只支援本檔 inputSchema 用到的 JSON Schema 子集；深層業務驗證
    （signal 過 session schema、手勢過 anchored-gesture schema）
    由各 tool 內既有的 validate() 負責。
    """
    expected = schema.get("type")
    if expected in _TYPE_CHECKS and not isinstance(value, _TYPE_CHECKS[expected]):
        return f"{path}：型別應為 {expected}，實得 {type(value).__name__}"

    if expected == "string":
        min_len = schema.get("minLength", 0)
        if len(value) < min_len:
            return f"{path}：不得為空字串"

    if expected == "object" and isinstance(value, dict):
        for key in schema.get("required", []):
            if key not in value:
                return f"{path}.{key}：缺少必填欄位"
        props: dict = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            for key in value:
                if key not in props:
                    return f"{path}.{key}：未知欄位"
        for key, sub_schema in props.items():
            if key in value:
                violation = _first_schema_violation(value[key], sub_schema, f"{path}.{key}")
                if violation:
                    return violation

    if expected == "array" and isinstance(value, list):
        item_schema = schema.get("items")
        if item_schema:
            for i, item in enumerate(value):
                violation = _first_schema_violation(item, item_schema, f"{path}[{i}]")
                if violation:
                    return violation

    return None


# ─────────────────────────────────────────────────────────────────────────────
# JSON-RPC 與 MCP tool 結果的組裝小工具（純函式）
# ─────────────────────────────────────────────────────────────────────────────


def _make_result(msg_id: Any, result: dict) -> dict:
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _make_error(msg_id: Any, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


def _tool_text(payload: dict, is_error: bool = False) -> dict:
    """把 payload 包成 MCP tool 結果（content 一段 text；錯誤時標 isError）。"""
    result: dict[str, Any] = {
        "content": [
            {"type": "text", "text": json.dumps(payload, ensure_ascii=False)}
        ]
    }
    if is_error:
        result["isError"] = True
    return result


def _tool_error(message: str, raw: str | None = None) -> dict:
    """組出 isError 的 tool 結果：error 放白話句（欄位路徑保留），raw 放原文。

    決策 2026-07-12-error-plain-language-layer：第三方英文原文不進白話句，
    降到信封的 raw 欄位（宿主除錯用），使用者看到的一律是白話。
    """
    payload: dict[str, Any] = {"error": message}
    if raw is not None:
        payload["raw"] = raw
    return _tool_text(payload, is_error=True)


# ─────────────────────────────────────────────────────────────────────────────
# 骨架載入（propose 的快層用：ack 之前就要確認骨架可得，fail-closed）
# ─────────────────────────────────────────────────────────────────────────────


def _load_skeleton(catalog_id: str) -> str:
    """讀 assets/diagram-guides/<id>.md，抽出第一個 ```mermaid 圍欄程式碼區塊。

    找不到指南檔或指南裡沒有 mermaid 區塊 → raise RuntimeError（fail-closed，
    由快層轉成誠實的 tool 錯誤，絕不先 ack 再讓背景默默失敗）。
    """
    guide_path = _GUIDES_DIR / f"{catalog_id}.md"
    if not guide_path.is_file():
        raise RuntimeError(f"找不到圖指南：{guide_path}")
    text = guide_path.read_text(encoding="utf-8")

    # 抽第一個 ```mermaid … ``` 區塊（逐行走訪，不用 re 以保持簡單可讀）
    lines = text.splitlines()
    block: list[str] = []
    inside = False
    for line in lines:
        if not inside and line.strip().startswith("```mermaid"):
            inside = True
            continue
        if inside:
            if line.strip() == "```":
                return "\n".join(block).rstrip() + "\n"
            block.append(line)
    raise RuntimeError(f"指南 {guide_path.name} 內沒有 mermaid 骨架區塊")


# ─────────────────────────────────────────────────────────────────────────────
# 伺服器本體
# ─────────────────────────────────────────────────────────────────────────────


class McpServer:
    """JSON-RPC 2.0 over stdio 的 MCP 伺服器（單執行緒主迴圈＋背景生成執行緒）。"""

    def __init__(self, stdin: Any = None, stdout: Any = None) -> None:
        self._in = stdin if stdin is not None else sys.stdin
        self._out = stdout if stdout is not None else sys.stdout
        self._out_lock = threading.Lock()
        self._bg_threads: list[threading.Thread] = []
        self._bg_lock = threading.Lock()
        # 路由資料（規則表＋圖目錄）延遲載入、載入一次共用
        self._routing_cache: tuple[list[dict], tuple[dict, ...]] | None = None

    # ── 主迴圈 ──────────────────────────────────────────────────────────────

    def serve_forever(self) -> None:
        """逐行讀 stdin 處理；EOF → join 背景執行緒後優雅收場。"""
        for line in self._in:
            self._handle_line(line)
        self._join_background()

    def _handle_line(self, line: str) -> None:
        stripped = line.strip()
        if not stripped:
            return
        try:
            msg = json.loads(stripped)
        except json.JSONDecodeError as exc:
            self._write(_make_error(None, -32700, f"Parse error：{exc}"))
            return
        if not isinstance(msg, dict):
            self._write(_make_error(None, -32600, "Invalid Request：訊息必須是 JSON 物件"))
            return
        response = self._dispatch(msg)
        if response is not None:
            self._write(response)

    def _write(self, obj: dict) -> None:
        with self._out_lock:
            self._out.write(json.dumps(obj, ensure_ascii=False) + "\n")
            self._out.flush()

    def _join_background(self) -> None:
        """收場前等所有背景生成執行緒做完（不留殭屍）；逾時如實記 stderr。"""
        with self._bg_lock:
            threads = list(self._bg_threads)
        for t in threads:
            t.join(timeout=_JOIN_TIMEOUT_SECONDS)
            if t.is_alive():
                _log(f"背景執行緒 {t.name} 於 {_JOIN_TIMEOUT_SECONDS} 秒內未收尾")

    # ── JSON-RPC 分派 ───────────────────────────────────────────────────────

    def _dispatch(self, msg: dict) -> dict | None:
        """處理一則訊息；回傳回應物件（通知回 None）。"""
        method = msg.get("method")
        msg_id = msg.get("id")
        is_request = "id" in msg  # 沒有 id ＝ 通知，一律不回應

        if not isinstance(method, str) or not method:
            return _make_error(msg_id, -32600, "Invalid Request：缺 method") if is_request else None

        params = msg.get("params")
        if params is None:
            params = {}
        if not isinstance(params, dict):
            return _make_error(msg_id, -32602, "params 必須是物件") if is_request else None

        if method == "initialize":
            return _make_result(msg_id, self._on_initialize(params)) if is_request else None
        if method == "notifications/initialized":
            return None  # 通知：接受、無回應
        if method == "ping":
            return _make_result(msg_id, {}) if is_request else None
        if method == "tools/list":
            return _make_result(msg_id, self._on_tools_list()) if is_request else None
        if method == "tools/call":
            return self._on_tools_call(msg_id, params, is_request)

        return _make_error(msg_id, -32601, f"Method not found：{method}") if is_request else None

    def _on_initialize(self, params: dict) -> dict:
        client_version = params.get("protocolVersion")
        version = client_version if isinstance(client_version, str) and client_version else _DEFAULT_PROTOCOL_VERSION
        return {
            "protocolVersion": version,
            "capabilities": {"tools": {}},
            "serverInfo": dict(_SERVER_INFO),
        }

    def _on_tools_list(self) -> dict:
        tools = [
            {
                "name": name,
                "description": spec["description"],
                "inputSchema": spec["inputSchema"],
            }
            for name, spec in _TOOLS.items()
        ]
        return {"tools": tools}

    def _on_tools_call(self, msg_id: Any, params: dict, is_request: bool) -> dict | None:
        name = params.get("name")
        if name not in _TOOLS:
            # 未知 tool 是「協定層」錯誤 → JSON-RPC error（非 tool 結果）
            return (
                _make_error(msg_id, -32602, f"未知 tool：{name!r}") if is_request else None
            )

        arguments = params.get("arguments")
        if arguments is None:
            arguments = {}
        result = self._call_tool(str(name), arguments)
        return _make_result(msg_id, result) if is_request else None

    def _call_tool(self, name: str, arguments: Any) -> dict:
        """先照 inputSchema 驗參數，再分派；任何例外都收斂成 isError 結果。"""
        violation = _first_schema_violation(arguments, _TOOLS[name]["inputSchema"], "arguments")
        if violation:
            return _tool_error(f"參數不合 schema：{violation}")

        handlers: dict[str, Callable[[dict], dict]] = {
            "propose_diagram": self._tool_propose_diagram,
            "continue_dialogue": self._tool_continue_dialogue,
        }
        try:
            return handlers[name](arguments)
        except Exception as exc:  # noqa: BLE001 - 工具失敗不可拖垮伺服器（fail-closed）
            _log(f"tool {name} 未預期失敗：{exc}\n{traceback.format_exc()}")
            return _tool_error(
                "工具執行途中出了問題，這次沒有完成；技術原因已記在伺服器日誌。",
                raw=f"{type(exc).__name__}: {exc}",
            )

    # ── 路由資料（延遲載入一次）─────────────────────────────────────────────

    def _routing(self) -> tuple[list[dict], tuple[dict, ...]]:
        if self._routing_cache is None:
            rules = load_rules_from_file(_RULES_PATH)
            catalog = load_catalog_from_file(_CATALOG_PATH)
            self._routing_cache = (rules, catalog)
        return self._routing_cache

    # ── tool 1：propose_diagram（兩段式，ADR-7）────────────────────────────

    def _tool_propose_diagram(self, arguments: dict) -> dict:
        """快層：決定性選圖＋可行性檢查＋秒回 ack；慢層：背景執行緒落骨架草稿。

        fail-closed 原則：ack 是一句承諾（「正在畫…」）。凡是快層就能便宜
        判定「這張圖畫不出來」的情況——選定的圖沒有骨架指南、dossier 路徑
        被既存檔案占住——一律在 ack 之前誠實回錯，不先承諾再讓背景默默失敗。
        """
        # ① 訊號過 session schema（不合法 → isError，訊息含欄位路徑）
        try:
            signal = validate(arguments["signal"], "session")
        except SchemaValidationError as exc:
            return _tool_error(
                plain_schema_sentence(str(exc), subject="signal"), raw=str(exc)
            )

        # ② dossier 路徑可行性：被既存「檔案」占住 → 背景 mkdir 必敗，先回錯
        dossier_abs = Path(arguments["dossier"]).resolve()
        if dossier_abs.exists() and not dossier_abs.is_dir():
            return _tool_error(f"dossier 路徑被既存檔案占住，不是資料夾：{dossier_abs}")

        # ③ 決定性路由器選圖（不碰 LLM、不碰隨機）
        try:
            rules, catalog = self._routing()
            decision = route(signal, rules, catalog)
        except SchemaValidationError as exc:
            # jsonschema 英文細節翻白話（路徑保留）
            return _tool_error(
                plain_schema_sentence(str(exc), subject="選圖用的訊號"), raw=str(exc)
            )
        except NoRouteError as exc:
            # NoRouteError 本來就是白話單行（無規則命中），照原樣進對話
            # （決策 2026-07-12 第 4 點：做對的邊界不重做）
            return _tool_error(f"選圖失敗：{exc}")
        except RouterRuleError as exc:
            # 載入類 RouterRuleError 是兩行制信封（白話行＋「原文：」行）：
            # 白話行進對話、英文原文降到 raw 通道（決策 2026-07-12 第 3 點）；
            # 規則驗證類本來就是白話單行，拆信封後原樣通過（raw 為 None）
            plain, raw = split_envelope(str(exc))
            return _tool_error(f"選圖失敗：{plain}", raw=raw)

        primary: dict = decision["primary"]

        # ④ 骨架可得性也在快層驗（讀一個小 .md，微秒級）：沒有指南就沒有
        #    草稿可生——例如橋接圖（bridge）是對談中由宿主 LLM 生成的，
        #    沒有骨架指南——此時誠實回錯，請宿主走對談路徑，不假裝在畫。
        try:
            skeleton = _load_skeleton(primary["id"])
        except RuntimeError as exc:
            return _tool_error(
                f"已選定「{primary['name']}」但無法生成骨架草稿：{exc}；"
                "這張圖請由宿主在對談中直接生成"
            )

        request_id = uuid.uuid4().hex

        # ⑤ 開背景執行緒（慢層）：經 write_dossier 落草稿
        self._spawn_generation(str(dossier_abs), primary, skeleton, request_id)

        # ⑥ 立即回 ack（快層）——不等生成
        return _tool_text(
            {
                "ack": f"正在畫…（已選定：{primary['name']}）",
                "requestId": request_id,
            }
        )

    def _spawn_generation(
        self, dossier_path: str, entry: dict, skeleton: str, request_id: str
    ) -> None:
        thread = threading.Thread(
            target=_generate_draft,
            args=(dossier_path, entry, skeleton),
            name=f"jarvis-generate-{entry['id']}-{request_id[:8]}",
            daemon=False,  # 非 daemon：收場時 join，保證不留殭屍
        )
        with self._bg_lock:
            # 順手清掉已完成的執行緒，避免長會談下清單無限長大
            self._bg_threads = [t for t in self._bg_threads if t.is_alive()]
            self._bg_threads.append(thread)
        thread.start()

    # ── tool 2：continue_dialogue（決定性支架）─────────────────────────────

    def _tool_continue_dialogue(self, arguments: dict) -> dict:
        """回宿主 LLM 說話所需的決定性支架。

        誠實定位：本伺服器沒有 LLM。這裡回的不是「下一句話」，而是宿主 LLM
        生成下一句話所需的決定性材料——清洗旗標、目前階段、該階段的 StageGuide
        （goal／notGoals／hardRails／fallback），以及三軸成熟度全部 ≥ 0.7
        （決定性門檻，spec/08 §8.8）才附上的 routerResult（決定性選圖）。
        """
        dossier_abs = Path(arguments["dossier"]).resolve()

        # ① 讀卷宗的 session.json（沒有 → fail-closed，不編故事）
        session_path = dossier_abs / ".design" / "session.json"
        if not session_path.is_file():
            return _tool_error(
                f"卷宗缺 .design/session.json（{session_path}）；請先由主流程建立卷宗"
            )
        try:
            raw_session = json.loads(session_path.read_text(encoding="utf-8"))
        except OSError as exc:
            return _tool_error(
                "session.json 打不開（可能被鎖住或沒有權限），稍後再試一次。",
                raw=str(exc),
            )
        except json.JSONDecodeError as exc:
            return _tool_error(
                f"session.json 的內容不是合法的 JSON，{translate_json_decode_error(exc)}。",
                raw=str(exc),
            )
        try:
            session = validate(raw_session, "session")
        except SchemaValidationError as exc:
            return _tool_error(
                plain_schema_sentence(str(exc), subject="session.json"), raw=str(exc)
            )

        # ② userText 過清洗通道（不變式 9／15）：標旗不消音
        clean = sanitize(arguments["userText"])

        # ③ 該階段的 StageGuide（Phase 與 stage_id 一對一）
        phase: str = session["phase"]
        try:
            guide = load_stage_guide(phase)
        except SchemaValidationError as exc:
            return _tool_error(
                plain_schema_sentence(str(exc), subject="StageGuide"), raw=str(exc)
            )
        except StageGuideNotFoundError as exc:  # plain 是白話句；英文原文走 raw 通道
            return _tool_error(f"StageGuide 載入失敗：{exc.plain}", raw=exc.raw)

        payload: dict[str, Any] = {
            "flags": clean["flags"],
            "phase": phase,
            "stageGuide": {
                "goal": guide["goal"],
                "notGoals": guide["notGoals"],
                "hardRails": guide["hardRails"],
                "fallback": guide["fallback"],
            },
        }

        # ④ 三軸全過決定性門檻才附 routerResult；沒過就不附（不是錯誤）
        maturity: dict[str, float] = session["axisMaturity"]
        if all(v >= _MATURITY_GATE for v in maturity.values()):
            signal = {
                "phase": phase,
                "intentCategory": session["intentCategory"],
                "axisMaturity": maturity,
            }
            try:
                rules, catalog = self._routing()
                payload["routerResult"] = route(signal, rules, catalog)
            except (RouterRuleError, NoRouteError, SchemaValidationError) as exc:
                # 門檻過了但選不出圖：誠實不附，並記到 stderr（不假裝有結果）
                _log(f"continue_dialogue 選圖未附：{exc}")

        return _tool_text(payload)


# ─────────────────────────────────────────────────────────────────────────────
# 背景生成（模組層函式：propose 的慢層）
# ─────────────────────────────────────────────────────────────────────────────


def _generate_draft(dossier_path: str, entry: dict, skeleton: str) -> None:
    """背景執行緒本體：把快層讀妥的骨架經 write_dossier 落草稿；失敗如實記 stderr。

    先讓一小步（_HANDOFF_DELAY_SECONDS）確保快層 ack 先送達宿主，
    兩段式的兩個時間戳因此可觀察地分離（ADR-7）。
    落盤前先拿 _DOSSIER_WRITE_LOCK：write_dossier 非執行緒安全，
    並發 propose 不序列化會把 .design/diagrams.json 寫壞。
    """
    time.sleep(_HANDOFF_DELAY_SECONDS)
    catalog_id: str = entry["id"]
    try:
        with _DOSSIER_WRITE_LOCK:
            report = write_dossier(
                dossier_path,
                {
                    "diagrams": [
                        {
                            "catalogId": catalog_id,
                            "file": f"diagrams/{catalog_id}.mmd",
                            "mermaid": skeleton,
                        }
                    ]
                },
            )
        _log(f"背景生成完成：{catalog_id}（寫入 {len(report['written'])} 個檔案）")
    except Exception as exc:  # noqa: BLE001 - 背景失敗不可炸掉伺服器，如實記錄
        _log(f"背景生成失敗（{catalog_id}）：{exc}")


# ─────────────────────────────────────────────────────────────────────────────
# CLI 進入點
# ─────────────────────────────────────────────────────────────────────────────


def _main(argv: list[str] | None = None) -> int:
    # Windows 主控台預設 cp950 → 全部強制 UTF-8；stdout 換行固定 \n（一行一則 JSON）
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    server = McpServer()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        _log("收到中斷訊號，收場。")
        server._join_background()
    return 0


if __name__ == "__main__":
    sys.exit(_main())
