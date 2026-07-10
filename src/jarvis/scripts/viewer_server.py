"""C-15 自製檢視器伺服器（Python 標準庫 http.server，只綁 127.0.0.1）。

白話導讀
--------
這支程式在你自己的電腦上開一個小網站，把卷宗裡的 Mermaid 圖畫給你看。

**2026-07-10 拍板（ADR-12，全形態一步到位）**：手勢反寫引擎（原 `rewrite.py`，
C-16）已隨反寫引擎一起退役——技能形態新產出的 `.mmd` 一律是草稿與匯出物，
不再享有正本地位，也不再提供「畫布上亂畫、按整理套用手勢」這條路（見
spec/09 的 ADR-12 條目、`src/jarvis/SKILL.md` 的「圖互動」章）。本模組現在
只保留讀圖功能（GET /api/diagrams、/api/diagram、靜態頁面）；`POST
/api/format` 端點仍在（避免前端與既有測試整段跟著炸），但呼叫進去只會
拿到「此功能已退役」的錯誤，不再嘗試改寫或落盤。舊版管線示意圖（僅供
追溯，已非現況）：

    前端把塗鴉變成「帶錨點手勢清單」（幾何算，不靠 AI）
      → POST /api/format
      → 這支伺服器把清單交給改寫器（rewrite，C-16，AI 判讀意圖）
      → 改寫器回「新的圖」或「一句確認問句」
      → 新的圖先過語法檢查（lint），過了才經卷宗寫入器落盤
      → 回前端重畫、清空塗鴉

安全與誠實（對應不變式 9/15）：
  - 讀圖的路徑一律鎖在卷宗目錄內；想讀卷宗外的檔一律 400（fail-closed）。
  - 跨站防護：雖然只綁 127.0.0.1，別的網頁仍可能叫你的瀏覽器「幫它」
    對本機發請求（drive-by／DNS rebinding）。所有請求走統一入口
    （parse_request）驗 Host 標頭的主機名必須是本機（不分大小寫、
    不驗埠號——擋 rebinding 只需要主機名，驗埠號反而誤殺 ssh 轉發埠
    與預設埠 80）；會寫檔的動詞（GET/HEAD 以外）再驗 Origin：主機名
    必須是本機，且埠號必須等於這次請求 Host 的埠號——擋掉「本機別的
    埠上的網頁」代發改寫（詳細規則與取捨見 spec/07 §7.4）。不合就回
    403，卷宗一個字都不會動。無 Origin 的請求（如 curl）照常放行——
    瀏覽器發跨站請求時一定會帶 Origin。

CLI 用法：
    python src/jarvis/scripts/viewer_server.py --dossier <dir> [--port 8765]
    找不到卷宗或找不到 mermaid → 印錯誤、exit 2（訊息說明怎麼裝）。
"""
from __future__ import annotations

import argparse
import html
import json
import sys
import tempfile
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

# conftest.py（測試時）與「以檔案直接執行」（CLI 時）都會把 scripts/ 放進 sys.path，
# 故以下同層匯入在兩種情境皆可解析。
from mmdlint import lint_mmd
from dossier import write_dossier
from sanitize import sanitize

# ── C-16 改寫器：已隨反寫引擎於 T-31 退役（ADR-12），rewrite.py 不再存在。──────
#    保留這個模組層全域名稱只為了兩件事：(1) 讓 /api/format 端點呼叫時有
#    東西可呼叫、能回一句誠實的退役訊息而不是 NameError；(2) 既有測試仍以
#    monkeypatch 注入固定值來驗證 _handle_format 管線本身（見
#    tests/test_viewer_server.py），不需要真的改寫器就能測完那條管線。
def rewrite_mmd(  # type: ignore[misc]
    current_mmd: str, gestures: list, clean_text: str | None = None
) -> dict:
    """手勢反寫引擎已退役的替身：被呼叫即清楚報錯（不假裝正常，fail-closed）。"""
    raise RuntimeError(
        "手勢反寫功能已隨反寫引擎退役（2026-07-10 拍板 ADR-12）；"
        "圖的正本已改為場景 JSON，技能形態不再提供手勢反寫整理，"
        "請直接用講的跟 jarvis 說要怎麼改圖。"
    )


# 前端靜態檔目錄：src/jarvis/viewer/
_VIEWER_DIR = Path(__file__).resolve().parent.parent / "viewer"

# 允許直接供應的前端靜態檔（白名單；副檔名 → content-type）
_CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}


class PathEscapeError(Exception):
    """要求的檔案路徑逃逸出卷宗目錄（違反 O-1 卷宗邊界）。"""


# ---------------------------------------------------------------------------
# 純函式輔助（可單元測試、不碰 HTTP）
# ---------------------------------------------------------------------------


def _mermaid_under(root: Path) -> Path | None:
    """看 root 這一層底下的 node_modules 有沒有瀏覽器版 mermaid；沒有 → None。

    先看標準位置 node_modules/mermaid/dist/mermaid.min.js，
    再退回遞迴搜尋 node_modules/**/mermaid*/dist/mermaid.min.js
    （涵蓋被別的套件夾帶、或安裝器擺放位置不同的情況）。
    """
    node_modules = root / "node_modules"
    if not node_modules.is_dir():
        return None
    canonical = node_modules / "mermaid" / "dist" / "mermaid.min.js"
    if canonical.is_file():
        return canonical
    matches = sorted(node_modules.glob("**/mermaid*/dist/mermaid.min.js"))
    return matches[0] if matches else None


def find_mermaid_js(
    script_dir: Path | None = None, cwd: Path | None = None
) -> Path:
    """由近到遠找瀏覽器版 mermaid（mermaid.min.js）；找不到就把找過的地方講清楚。

    白話：以前這裡假設「腳本一定放在 repo 的 src/jarvis/scripts/ 底下」，
    直接往上跳三層當 repo 根。技能佈署到 .claude/skills/jarvis/ 之後這個假設
    就錯了——會指到 .claude\\ 找不到其實已裝好的 mermaid，啟動必炸，錯誤訊息
    還叫人 npm install（誤導）。現在改成兩條路徑逐層往上找（直到磁碟根）：
      ① 腳本所在位置的每一層上層目錄；
      ② 目前工作目錄（cwd）的每一層上層目錄——涵蓋「技能裝在家目錄、
         人站在裝過 mermaid-cli 的專案裡執行」的正常用法。
    每一層都檢查它底下的 node_modules。都找不到 → raise RuntimeError，
    訊息列出找過的位置與兩種解法（不再誤導人去跑 npm install）。

    script_dir／cwd 參數是給測試注入用的；平常不用帶，取預設值即可。
    """
    start_script = (script_dir or Path(__file__).parent).resolve()
    start_cwd = (cwd or Path.cwd()).resolve()

    seen: set[Path] = set()
    for start in (start_script, start_cwd):
        for candidate in (start, *start.parents):
            if candidate in seen:
                continue
            seen.add(candidate)
            found = _mermaid_under(candidate)
            if found is not None:
                return found

    raise RuntimeError(
        "找不到瀏覽器版 mermaid（node_modules/**/mermaid*/dist/mermaid.min.js）。\n"
        "已找過這些位置（每一層都檢查過它底下的 node_modules，一路找到磁碟根）：\n"
        f"  ① 腳本所在位置：{start_script} 及其所有上層目錄\n"
        f"  ② 目前工作目錄：{start_cwd} 及其所有上層目錄\n"
        "兩種解法（擇一即可）：\n"
        "  1. 換到「已裝過 mermaid-cli 的專案根目錄」再執行一次啟動指令\n"
        "     （那裡的 node_modules 已內含 mermaid）。\n"
        "  2. 在目前目錄補裝一份：npm i -D @mermaid-js/mermaid-cli"
    )


def safe_relpath(dossier_abs: Path, file_str: str) -> str:
    """把使用者給的 file 參數鎖進卷宗目錄，回傳正規化的 POSIX 相對路徑。

    拒絕絕對路徑與 ../ 逃逸；違規 → raise PathEscapeError（呼叫端轉 400）。
    回傳值用正斜線（與 .design/diagrams.json 的鍵一致）。
    """
    if not file_str:
        raise PathEscapeError("file 不得為空")
    p = Path(file_str)
    if p.is_absolute():
        raise PathEscapeError(f"file 不得為絕對路徑：{file_str!r}")
    resolved = (dossier_abs / p).resolve()
    try:
        rel = resolved.relative_to(dossier_abs)
    except ValueError:
        raise PathEscapeError(f"file 逃逸出卷宗目錄：{file_str!r}") from None
    return rel.as_posix()


def read_manifest(dossier_abs: Path) -> dict[str, dict]:
    """讀 .design/diagrams.json（圖目錄清單）；不存在或壞掉 → 回空字典。"""
    p = dossier_abs / ".design" / "diagrams.json"
    if not p.is_file():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def list_diagrams(dossier_abs: Path) -> list[dict]:
    """圖清單＝.design/diagrams.json 的鍵 ∪ diagrams/*.mmd 檔案（聯集、去重、排序）。

    每筆：{"file": str, "name": str|None, "approxNote": str|None, "registered": bool}。
    只在 manifest 登記的圖才有 name／approxNote，孤兒圖兩者為 None。
    registered＝這張圖是否登記在卷宗清單裡：True 才能整理（改），
    False 是「只在檔案系統、沒收進卷宗」的孤兒圖，前端據此標成唯讀。
    """
    manifest = read_manifest(dossier_abs)
    files: set[str] = set(manifest.keys())

    diagrams_dir = dossier_abs / "diagrams"
    if diagrams_dir.is_dir():
        for p in diagrams_dir.glob("*.mmd"):
            files.add(f"diagrams/{p.name}")

    entries: list[dict] = []
    for f in sorted(files):
        info = manifest.get(f, {})
        entries.append(
            {
                "file": f,
                "name": info.get("name"),
                "approxNote": info.get("approxNote"),
                "registered": f in manifest,
            }
        )
    return entries


def catalog_id_for(dossier_abs: Path, file_rel: str) -> str | None:
    """從 manifest 查某張圖的 catalogId；查無 → None（呼叫端 fail-closed）。"""
    manifest = read_manifest(dossier_abs)
    info = manifest.get(file_rel)
    if not isinstance(info, dict):
        return None
    cid = info.get("catalogId")
    return cid if isinstance(cid, str) and cid else None


def _sanitize_gesture(gesture: Any) -> Any:
    """把手勢裡的不可信文字欄位（text／name）過清洗通道（不變式 15）。

    不可變：回傳新的 dict，不改原件。非 dict 原樣回傳（交給改寫器判斷）。
    """
    if not isinstance(gesture, dict):
        return gesture
    out = dict(gesture)
    for field in ("text", "name"):
        val = out.get(field)
        if isinstance(val, str):
            out[field] = sanitize(val)["text"]
    return out


def lint_text(mermaid_text: str) -> dict:
    """把候選 mermaid 文字寫到暫存檔後過語法檢查（lint_mmd 吃路徑）。

    回傳 {"ok": bool, "error": str|None}。以模組層 lint_mmd 呼叫，測試可 monkeypatch。
    """
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "candidate.mmd"
        p.write_text(mermaid_text, encoding="utf-8")
        return lint_mmd(str(p))


# 跨站防護允許的本機主機名（比對前先去埠號、轉小寫）
_LOCAL_HOSTNAMES = frozenset({"127.0.0.1", "localhost", "[::1]"})


def is_local_host_header(value: str | None) -> bool:
    """Host 標頭的「主機名」是不是本機（127.0.0.1／localhost／[::1]）。

    白話：擋 DNS rebinding 只需要驗主機名——攻擊靠的是假網域名，不是
    埠號；反過來說，驗埠號會誤殺正當用法（ssh 轉發埠、IDE 自動轉埠、
    預設埠 80 時瀏覽器一律省略「:80」）。所以只取主機名比對：不分
    大小寫（HTTP 規定 host 名不分大小寫）、埠號一律忽略。
    沒有 Host 標頭 → False（fail-closed）。
    """
    if not value:
        return False
    host = value.strip().lower()
    if host.startswith("["):  # IPv6 literal，如 [::1]:8765 —— 括號內才是主機名
        host = host.split("]", 1)[0] + "]"
    elif ":" in host:
        host = host.rsplit(":", 1)[0]
    return host in _LOCAL_HOSTNAMES


def _netloc_port(netloc: str, default: int) -> int:
    """從 netloc（可含埠號、可為 [::1]:8765 這種 IPv6 形式）取出埠號。

    沒寫埠號 → 回 default；埠號寫壞（非數字）→ 回 -1，不會等於任何
    合法埠（fail-closed）。
    """
    value = netloc.strip()
    if value.startswith("["):
        rest = value.split("]", 1)[1] if "]" in value else ""
        port_str = rest[1:] if rest.startswith(":") else ""
    else:
        port_str = value.rsplit(":", 1)[1] if ":" in value else ""
    if not port_str:
        return default
    try:
        return int(port_str)
    except ValueError:
        return -1


def is_local_origin(origin: str, request_host: str) -> bool:
    """Origin 是不是「同一個本機入口」開的網頁發的（fail-closed）。

    兩個條件都要成立：
      ① Origin 的主機名是本機（127.0.0.1／localhost／[::1]，不分大小寫）；
      ② Origin 的埠號 == 這次請求 Host 標頭的埠號（沒寫埠號就依慣例
         補預設：Origin 依 scheme（http 80／https 443）、Host 補 80，
         因為本服務只走 http）。
    白話：光驗「主機名是本機」不夠——本機別的埠上的網頁（例如埠 3000
    的 dev server 被塞了惡意 JS）發過來的 Origin 也是 localhost，但它
    的埠號對不上這次請求的入口，就會被擋。而轉發埠情境（ssh -L、IDE
    轉埠）裡頁面網址與它發的請求走同一個轉發埠，兩個埠號天生相同，
    不會被誤殺。「null」等非 URL 值解析不出本機主機名，自然 False。
    """
    parsed = urlparse(origin)
    if parsed.scheme not in {"http", "https"}:
        return False
    if not is_local_host_header(parsed.netloc):
        return False
    origin_default = 80 if parsed.scheme == "http" else 443
    return _netloc_port(parsed.netloc, origin_default) == _netloc_port(request_host, 80)


# ---------------------------------------------------------------------------
# HTTP 伺服器與處理器
# ---------------------------------------------------------------------------


class _ViewerServer(ThreadingHTTPServer):
    """帶設定的執行緒 HTTP 伺服器（只綁 127.0.0.1）。"""

    daemon_threads = True
    allow_reuse_address = True
    # build_server 會填入：{"dossier_abs": Path, "viewer_dir": Path, "mermaid_path": Path}
    viewer_config: dict


class _ViewerHandler(BaseHTTPRequestHandler):
    """路由：GET / 靜態檔、/api/diagrams、/api/diagram；POST /api/format。"""

    server_version = "JarvisViewer/1.0"

    # 靜音預設日誌，保持測試輸出乾淨（需要除錯時可改成寫檔）。
    def log_message(self, *args: Any) -> None:  # noqa: D401
        return

    # ── 共用回應工具 ────────────────────────────────────────────────────────

    @property
    def _config(self) -> dict:
        return self.server.viewer_config  # type: ignore[attr-defined]

    def _send_bytes(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, status: int, obj: Any) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, body, "application/json; charset=utf-8")

    # ── 跨站防護（Host／Origin 檢查）────────────────────────────────────────

    def parse_request(self) -> bool:
        """統一入口：每個請求先過跨站防護，才會進到任何 do_* 方法。

        放在 parse_request（http.server 每個請求必經的解析步驟）而不是
        各 do_* 開頭，讓日後新增的動詞處理器天生被涵蓋，不靠「記得加
        一行」。回 False → 標準庫直接結束這次請求（403 已在裡面送出）。
        """
        if not super().parse_request():
            return False
        # 唯讀動詞只驗 Host；其餘動詞（可能寫檔）連 Origin 一起驗
        if self._reject_cross_site(check_origin=self.command not in {"GET", "HEAD"}):
            self.close_connection = True
            return False
        return True

    def _reject_cross_site(self, *, check_origin: bool) -> bool:
        """跨站防護：擋掉「別的網站叫瀏覽器代發」的請求（fail-closed）。

        白話：這台伺服器只綁本機，但惡意網頁仍可能叫你的瀏覽器幫它對
        127.0.0.1 發請求。兩道檢查（規則與取捨見 spec/07 §7.4）：
          ① Host 標頭的主機名必須是本機（127.0.0.1／localhost／[::1]，
             不分大小寫、不驗埠號）——擋 DNS rebinding（用假網域名指到
             127.0.0.1 繞同源限制）。
          ② （只在 check_origin=True 時）Origin 標頭存在時，主機名必須
             是本機、埠號必須等於這次請求 Host 的埠號——擋外部網站，也
             擋「本機別的埠上的網頁」代發。無 Origin（curl 等非瀏覽器
             工具）放行——瀏覽器發跨站請求一定帶 Origin。

        回 True 表示已擋下（403 已送出）。
        """
        if not is_local_host_header(self.headers.get("Host")):
            self._refuse(
                "已拒絕這次請求：它不是從本機檢視器網址發出的"
                "（Host 標頭的主機名不是 127.0.0.1/localhost，可能是外部網頁假冒）。"
            )
            return True
        if check_origin:
            origin = self.headers.get("Origin")
            if origin is not None and not is_local_origin(
                origin, self.headers.get("Host") or ""
            ):
                self._refuse(
                    "已拒絕這次請求：它不是這個檢視器自己的頁面發出的"
                    "（Origin 的主機名不是本機，或埠號與這次請求的入口不同）。"
                    "為防止其他網頁改寫你的卷宗，"
                    "只有從本機同一個入口開啟的檢視器頁面能送出整理請求。"
                )
                return True
        return False

    def _refuse(self, message: str) -> None:
        """回 403；對方已斷線就靜靜放掉（drive-by 探測常發完就斷，不洗版）。"""
        try:
            self._send_json(403, {"error": message})
        except ConnectionError:
            pass

    # ── GET ─────────────────────────────────────────────────────────────────

    def do_GET(self) -> None:  # noqa: N802 - http.server 介面命名
        parsed = urlparse(self.path)
        route = parsed.path

        try:
            if route == "/" or route == "/index.html":
                self._serve_static("index.html")
            elif route == "/vendor/mermaid.js":
                self._serve_mermaid()
            elif route == "/api/diagrams":
                self._send_json(200, list_diagrams(self._config["dossier_abs"]))
            elif route == "/api/diagram":
                self._get_diagram(parse_qs(parsed.query))
            elif route.lstrip("/") in {"app.js", "geometry.js", "gestures.js", "style.css"}:
                self._serve_static(route.lstrip("/"))
            else:
                self._send_json(404, {"error": f"未知路徑：{route}"})
        except ConnectionError:  # 客戶端提早關閉連線（Windows 常見 reset），不算錯
            pass

    def _serve_static(self, name: str) -> None:
        viewer_dir: Path = self._config["viewer_dir"]
        target = (viewer_dir / name).resolve()
        # 靜態檔也鎖在 viewer 目錄內（白名單已限制 name，這裡雙保險）
        try:
            target.relative_to(viewer_dir.resolve())
        except ValueError:
            self._send_json(400, {"error": "非法靜態路徑"})
            return
        if not target.is_file():
            self._send_json(404, {"error": f"找不到 {name}"})
            return
        # index.html 特案：把「重啟指令」占位符換成真值再送出。
        # 前端連線中斷的橫幅要顯示「怎麼重開」，但真正的腳本路徑、卷宗、
        # 連接埠只有伺服器知道；前端寫死會給錯的路徑，反而誤導人。
        if name == "index.html":
            self._serve_index_html(target)
            return
        ctype = _CONTENT_TYPES.get(target.suffix, "application/octet-stream")
        self._send_bytes(200, target.read_bytes(), ctype)

    def _serve_index_html(self, target: Path) -> None:
        """供應 index.html：把 __RESTART_CMD__ 占位符換成真實重啟指令再送。

        白話：這頁的連線中斷橫幅要教人「怎麼把伺服器重新開起來」，那串
        指令的真值（本腳本路徑、卷宗目錄、連接埠）只有伺服器當下才知道，
        所以在送出頁面時當場填進去，並經 html.escape 消毒（防 XSS）。
        占位符不存在（舊版或別種 HTML）→ 原樣送出（fail-open，不擋既有頁面）。
        """
        page = target.read_text(encoding="utf-8")
        token = "__RESTART_CMD__"
        if token in page:
            script_path = Path(__file__).resolve()
            dossier_abs: Path = self._config["dossier_abs"]
            port = self.server.server_address[1]  # type: ignore[attr-defined]
            # 路徑一律加雙引號：Windows 常見「My Documents」「OneDrive - 公司名」
            # 這類含空白的路徑，不加引號的話貼進終端機會被拆成好幾截、跑不起來。
            restart_cmd = (
                f'python "{script_path}" --dossier "{dossier_abs}" --port {port}'
            )
            page = page.replace(token, html.escape(restart_cmd))
        self._send_bytes(
            200, page.encode("utf-8"), _CONTENT_TYPES[".html"]
        )

    def _serve_mermaid(self) -> None:
        mermaid_path: Path = self._config["mermaid_path"]
        if not mermaid_path.is_file():
            self._send_json(404, {"error": "mermaid 檔遺失"})
            return
        self._send_bytes(
            200, mermaid_path.read_bytes(), "text/javascript; charset=utf-8"
        )

    def _get_diagram(self, query: dict[str, list[str]]) -> None:
        files = query.get("file") or []
        if not files:
            self._send_json(400, {"error": "缺少 file 參數"})
            return
        dossier_abs: Path = self._config["dossier_abs"]
        try:
            rel = safe_relpath(dossier_abs, files[0])
        except PathEscapeError as exc:
            self._send_json(400, {"error": str(exc)})
            return
        target = dossier_abs / rel
        if not target.is_file():
            self._send_json(404, {"error": f"找不到圖：{rel}"})
            return
        # 回 JSON 信封：content 是 .mmd 原文，mtime 是檔案最後修改時間（秒）。
        # 前端每 2 秒輪詢一次，靠 mtime 比對「圖有沒有被外部（口述改圖）改過」。
        # 順序刻意「先取 mtime、再讀內容」：就算兩步之間檔案又被改，回應裡的
        # mtime 只會偏舊，下一輪輪詢仍會察覺變化再抓一次，不會漏更新。
        try:
            mtime = target.stat().st_mtime
            content = target.read_text(encoding="utf-8")
        except OSError as exc:
            self._send_json(404, {"error": f"讀取失敗：{exc}"})
            return
        self._send_json(200, {"file": rel, "content": content, "mtime": mtime})

    # ── POST ────────────────────────────────────────────────────────────────

    def do_POST(self) -> None:  # noqa: N802 - http.server 介面命名
        # 跨站防護（Host＋Origin）已在統一入口 parse_request 做完才會走到這裡
        parsed = urlparse(self.path)
        if parsed.path != "/api/format":
            self._send_json(404, {"error": f"未知路徑：{parsed.path}"})
            return

        payload = self._read_json_body()
        if payload is None:
            self._send_json(400, {"error": "請求主體不是合法 JSON"})
            return
        try:
            self._handle_format(payload)
        except ConnectionError:  # 客戶端提早關閉連線（Windows 常見 reset），不算錯
            pass

    def _read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        raw = self.rfile.read(length) if length > 0 else b""
        try:
            obj = json.loads(raw.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return None
        return obj if isinstance(obj, dict) else None

    def _handle_format(self, payload: dict) -> None:
        dossier_abs: Path = self._config["dossier_abs"]

        # ① 檔案路徑：必填、鎖在卷宗內（逃逸 → 400，fail-closed）
        file_str = payload.get("file")
        if not isinstance(file_str, str) or not file_str:
            self._send_json(400, {"error": "缺少 file"})
            return
        try:
            rel = safe_relpath(dossier_abs, file_str)
        except PathEscapeError as exc:
            self._send_json(400, {"error": str(exc)})
            return

        target = dossier_abs / rel
        if not target.is_file():
            self._send_json(404, {"error": f"找不到圖：{rel}"})
            return

        # ② 孤兒圖早退：這張圖沒登記進 .design/diagrams.json（查無 catalogId），
        #    只能看不能改。趁還沒讀手勢、還沒跑改寫＋語法檢查這條要 1–5 秒的
        #    昂貴管線之前先擋下，省下白工，並回一句白話下一步（fail-closed）。
        catalog_id = catalog_id_for(dossier_abs, rel)
        if catalog_id is None:
            self._send_json(
                200,
                {
                    "error": "這張圖還沒登記進卷宗清單，目前只能看、不能改——"
                    "請回 jarvis 對談把它收進卷宗後，再來整理。"
                },
            )
            return

        gestures = payload.get("gestures")
        if not isinstance(gestures, list):
            self._send_json(400, {"error": "gestures 必須是陣列"})
            return

        current_mmd = target.read_text(encoding="utf-8")

        # ③ 不可信文字先過清洗通道（不變式 15）：頂層 text ＋ 每個手勢的 text/name
        raw_text = payload.get("text")
        clean_text = (
            sanitize(raw_text)["text"] if isinstance(raw_text, str) else None
        )
        clean_gestures = [_sanitize_gesture(g) for g in gestures]

        # ④ 交給改寫器（C-16，AI 判讀）——以模組層 rewrite_mmd 呼叫（可 monkeypatch）
        try:
            result = rewrite_mmd(current_mmd, clean_gestures, clean_text)
        except Exception as exc:  # noqa: BLE001 - 改寫器任何失敗都轉成 error，不落盤
            self._send_json(200, {"error": f"改寫失敗：{exc}"})
            return

        if not isinstance(result, dict):
            self._send_json(200, {"error": "改寫器回傳格式不正確"})
            return

        # ⑤ 歧義先問：改寫器回 question → 原封轉回前端（passthrough，不落盤）
        if "question" in result:
            self._send_json(200, {"question": result["question"]})
            return

        new_mmd = result.get("new_mmd")
        if not isinstance(new_mmd, str) or not new_mmd:
            self._send_json(200, {"error": "改寫器未提供有效的 new_mmd"})
            return

        # ⑥ 語法檢查：沒過就不落盤（fail-closed）
        lint = lint_text(new_mmd)
        if not lint.get("ok"):
            self._send_json(200, {"error": f"語法檢查未過：{lint.get('error')}"})
            return

        # ⑦ 落盤：catalogId 在步驟②查過一次（讓孤兒圖免跑昂貴管線），但改寫＋
        #    語法檢查要花好幾秒——這段期間 manifest 可能被外部改掉（例如 jarvis
        #    對談剛好在整理卷宗）。落盤前用「現在的」manifest 再查一次（很便宜，
        #    只是讀一個 JSON），登記已被移除就不寫（fail-closed）。
        catalog_id = catalog_id_for(dossier_abs, rel)
        if catalog_id is None:
            self._send_json(
                200,
                {
                    "error": "這張圖剛剛被移出卷宗清單（整理期間清單變了），"
                    "為了不寫錯，這次先不改。請確認卷宗狀態後再試一次。"
                },
            )
            return
        try:
            write_dossier(
                str(dossier_abs),
                {"diagrams": [{"catalogId": catalog_id, "file": rel, "mermaid": new_mmd}]},
            )
        except Exception as exc:  # noqa: BLE001 - 落盤失敗如實回報，不假裝成功
            self._send_json(200, {"error": f"卷宗寫入失敗：{exc}"})
            return

        self._send_json(200, {"ok": True, "new_mmd": new_mmd})


# ---------------------------------------------------------------------------
# 建構與啟動
# ---------------------------------------------------------------------------


def build_server(
    dossier_path: str | Path,
    port: int = 0,
    mermaid_path: str | Path | None = None,
) -> _ViewerServer:
    """建立（但不啟動）檢視器伺服器。

    port=0 → 由作業系統指派臨時埠（測試用）。
    mermaid_path=None → 啟動時以 find_mermaid_js() 探索；找不到 → raise RuntimeError。
    卷宗目錄不存在 → raise RuntimeError（fail-closed）。
    """
    dossier_abs = Path(dossier_path).resolve()
    if not dossier_abs.is_dir():
        raise RuntimeError(f"卷宗目錄不存在或不是資料夾：{dossier_abs}")

    mp = Path(mermaid_path).resolve() if mermaid_path is not None else find_mermaid_js()

    server = _ViewerServer(("127.0.0.1", port), _ViewerHandler)
    server.viewer_config = {
        "dossier_abs": dossier_abs,
        "viewer_dir": _VIEWER_DIR,
        "mermaid_path": mp,
    }
    return server


def _open_browser(url: str) -> None:
    """自動開瀏覽器；開不成不算錯，印一句提示請使用者自己貼網址即可。"""
    try:
        opened = webbrowser.open(url)
    except Exception:  # noqa: BLE001 - 開瀏覽器失敗不影響伺服器運作
        opened = False
    if not opened:
        print(f"（瀏覽器沒有自動開起來，請自己把這個網址貼到瀏覽器：{url}）")


def _main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows 主控台 cp950 → 強制 UTF-8
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="C-15 自製檢視器伺服器（本機）")
    parser.add_argument("--dossier", required=True, help="卷宗根目錄路徑")
    parser.add_argument("--port", type=int, default=8765, help="連接埠（預設 8765）")
    parser.add_argument("--no-open", action="store_true", help="不要自動開瀏覽器")
    args = parser.parse_args(argv)

    try:
        server = build_server(args.dossier, port=args.port)
    except RuntimeError as exc:
        print(f"啟動失敗：{exc}", file=sys.stderr)
        return 2
    except OSError as exc:  # 連接埠被占用等
        print(f"啟動失敗（連接埠 {args.port} 不可用？）：{exc}", file=sys.stderr)
        return 2

    port = server.server_address[1]
    url = f"http://127.0.0.1:{port}/"
    # 啟動成功必印這兩行（讓不熟終端機的人也知道「開哪裡、怎麼關」）
    print(f"檢視器已啟動：{url}", flush=True)
    print("（關掉這個視窗＝關掉檢視器）", flush=True)
    if not args.no_open:
        # 預設自動開瀏覽器；開不成不算錯（_open_browser 會印提示請人手動開）。
        # daemon=True：啟動後馬上 Ctrl+C 時直接退出——不等計時器跑完，
        # 也不會對著已關閉的伺服器把瀏覽器開到打不開的網址。
        opener = threading.Timer(0.6, _open_browser, args=(url,))
        opener.daemon = True
        opener.start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已關閉。")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(_main())
