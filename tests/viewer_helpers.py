"""tests/viewer_helpers.py — test_viewer_server.py 與 test_viewer_server_security.py
共用的檢視器伺服器測試小工具。

白話：這兩支測試檔都要「起一個真的檢視器伺服器、用 HTTP 打它」，
本模組把重複的部分收在一處：起伺服器的 context manager、發 GET／POST
的小函式、假 mermaid.min.js 的產生方式，以及「repo 是否裝了真的瀏覽器版
mermaid」的偵測（給 skipif 用）。

tests/ 目錄沒有 __init__.py，pytest 預設的 prepend import mode 會把
tests/ 加進 sys.path，所以測試檔可直接 `import viewer_helpers` 使用。
"""
from __future__ import annotations

import json
import tempfile
import threading
import urllib.error
import urllib.request
from contextlib import contextmanager
from functools import cache
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Iterator

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
import viewer_server

# 一份語法正確的 bridge 圖，供各測試檔的 dossier fixture 共用
BRIDGE_MMD = """flowchart LR
  subgraph G["目標"]
    g1["很少用到的工具不必每家都買一支"]
  end
  subgraph C["系統要能做到"]
    c1["搜有沒有人有"]
  end
  g1 --> c1
"""

FAKE_MERMAID_JS = "/* fake mermaid for unit tests */\nvar mermaid={};\n"


def write_fake_mermaid(dir_path: Path) -> Path:
    """在 dir_path 底下寫一個很小的假 mermaid.min.js，回傳該檔路徑。

    讓依賴 mermaid 供應端點的測試不必依賴真檔（3.5MB，且要跑過 npm install）。
    """
    p = dir_path / "mermaid.min.js"
    p.write_text(FAKE_MERMAID_JS, encoding="utf-8")
    return p


@cache
def repo_mermaid_available() -> bool:
    """偵測「真的」瀏覽器版 mermaid 是否找得到（repo 有跑過 npm install）。

    找不到就讓依賴真檔的測試 skip（而不是 fail）——乾淨環境（例如 CI）
    不裝 node 也要能跑其餘測試。用 functools.cache 快取：這個函式在
    skipif 裡於收集期就會被呼叫，不該每個測試檔各自重跑一次檔案系統探索。
    """
    try:
        viewer_server.find_mermaid_js()
        return True
    except RuntimeError:
        return False


@contextmanager
def running_server(
    dossier_path: Path,
    mermaid_path: Path | None = None,
    viewer_dir: Path | None = None,
) -> Iterator[str]:
    """把伺服器起在隨機 port 的背景執行緒，yield base_url，結束時關閉。

    mermaid_path=None 時才建立暫存目錄、注入一個極小的假 mermaid.min.js：
    這些測試驗的是 HTTP 端點行為，不需要真的 mermaid，這樣「沒跑過
    npm install 的乾淨環境」（例如 CI）也能跑。真檔的探索邏輯由
    TestFindMermaidJs（tmp 佈景）與 test_find_mermaid_js_discovers_real_file
    （真 node_modules）專門驗。呼叫端若已自備 mermaid_path，就不必白建暫存目錄。

    viewer_dir 不為 None 時覆寫伺服器的前端靜態檔目錄（build_server 預設
    寫死成 repo 的 src/jarvis/viewer/）——讓 index.html 注入測試能指向一份
    自備的最小 HTML，不依賴 repo 實際的 index.html。
    """
    with tempfile.TemporaryDirectory() as td:
        if mermaid_path is None:
            mermaid_path = write_fake_mermaid(Path(td))
        srv: ThreadingHTTPServer = viewer_server.build_server(
            str(dossier_path), port=0, mermaid_path=mermaid_path
        )
        if viewer_dir is not None:
            srv.viewer_config["viewer_dir"] = viewer_dir  # type: ignore[attr-defined]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            port = srv.server_address[1]
            yield f"http://127.0.0.1:{port}"
        finally:
            srv.shutdown()
            srv.server_close()
            t.join(timeout=5)


def get(url: str, headers: dict[str, str] | None = None) -> tuple[int, bytes, str]:
    """GET，回 (status, body_bytes, content_type)。4xx/5xx 不丟例外。

    headers 可注入自訂標頭（例如假 Host，模擬 DNS rebinding 攻擊）。
    """
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), exc.headers.get("Content-Type", "")


def post_json(
    url: str, payload: dict, headers: dict[str, str] | None = None
) -> tuple[int, dict]:
    """POST JSON，回 (status, 解析後的 JSON body)。4xx/5xx 不丟例外。

    headers 可注入自訂標頭（例如跨站 Origin／假 Host，模擬外部網頁攻擊）。
    """
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url, data=data, method="POST",
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        try:
            return exc.code, json.loads(raw)
        except json.JSONDecodeError:
            return exc.code, {"_raw": raw}
