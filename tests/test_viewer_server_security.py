"""tests/test_viewer_server_security.py — 檢視器跨站防護與啟動體驗測試。

白話：這支測試補兩塊（自 test_viewer_server.py 拆出，保持檔案小而聚焦）：

一、跨站防護（郭老師發現的風險）：
    檢視器伺服器雖然只綁本機（127.0.0.1），但你逛到的惡意網頁可以叫
    「你的瀏覽器」代發 POST 到 127.0.0.1 來改寫你的卷宗（drive-by）。
    瀏覽器發跨站請求時一定會帶 Origin 標頭，所以伺服器的規則是：
      - Origin 存在但不同源 → 403（擋掉外部網頁代發）；
      - 無 Origin（curl 等非瀏覽器工具）→ 放行（既有用法不受影響）；
      - 每個請求（含 GET）另驗 Host 標頭必須指向本機——擋掉
        「用假網域名指到 127.0.0.1」的 DNS rebinding 繞法。

二、啟動體驗：
    CLI 啟動成功時 stdout 必印兩行——「檢視器已啟動：<URL>」與
    「（關掉這個視窗＝關掉檢視器）」；自動開瀏覽器失敗不算錯，
    印一句手動開啟的提示即可。
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Iterator

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
import viewer_server

_SERVER_SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "src" / "jarvis" / "scripts" / "viewer_server.py"
)

# 一份語法正確的 bridge 圖，供 fixture 卷宗使用
_BRIDGE_MMD = """flowchart LR
  subgraph G["目標"]
    g1["很少用到的工具不必每家都買一支"]
  end
  subgraph C["系統要能做到"]
    c1["搜有沒有人有"]
  end
  g1 --> c1
"""


# ---------------------------------------------------------------------------
# 共用 fixture 與工具（與 test_viewer_server.py 同款，為保持測試檔自足而複製）
# ---------------------------------------------------------------------------


@pytest.fixture
def dossier(tmp_path: Path) -> Path:
    """建立一份最小卷宗：一張登記在案的 bridge 圖。"""
    d = tmp_path / "demo"
    (d / "diagrams").mkdir(parents=True)
    (d / ".design").mkdir(parents=True)
    (d / "diagrams" / "00-bridge.mmd").write_text(_BRIDGE_MMD, encoding="utf-8")
    manifest = {
        "diagrams/00-bridge.mmd": {
            "catalogId": "bridge",
            "name": "開場橋接圖",
            "approxNote": "無原生橋接圖型別，以 4 欄 flowchart 近似",
        }
    }
    (d / ".design" / "diagrams.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return d


def _repo_mermaid_available() -> bool:
    """偵測「真的」瀏覽器版 mermaid 是否找得到（repo 有跑過 npm install）。

    找不到就讓依賴真檔的測試 skip（而不是 fail）——乾淨環境（例如 CI）
    不裝 node 也要能跑其餘測試。
    """
    try:
        viewer_server.find_mermaid_js()
        return True
    except RuntimeError:
        return False


@contextmanager
def running_server(dossier_path: Path) -> Iterator[str]:
    """把伺服器起在隨機 port 的背景執行緒，yield base_url，結束時關閉。

    注入一個極小的假 mermaid.min.js：跨站防護測試驗的是 HTTP 標頭行為，
    不需要真的 mermaid，這樣沒跑過 npm install 的乾淨環境（例如 CI）也能跑。
    """
    with tempfile.TemporaryDirectory() as td:
        fake_mermaid = Path(td) / "mermaid.min.js"
        fake_mermaid.write_text(
            "/* fake mermaid for unit tests */\nvar mermaid={};\n",
            encoding="utf-8",
        )
        srv: ThreadingHTTPServer = viewer_server.build_server(
            str(dossier_path), port=0, mermaid_path=fake_mermaid
        )
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            port = srv.server_address[1]
            yield f"http://127.0.0.1:{port}"
        finally:
            srv.shutdown()
            srv.server_close()
            t.join(timeout=5)


def _get(url: str, headers: dict[str, str] | None = None) -> tuple[int, bytes]:
    """GET，回 (status, body)。4xx/5xx 不丟例外。

    headers 可注入自訂標頭（例如假 Host，模擬 DNS rebinding 攻擊）。
    """
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def _post_json(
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


# ---------------------------------------------------------------------------
# 一、跨站防護：偽 Origin／假 Host → 403 且卷宗不動；同源與無 Origin 照常
# ---------------------------------------------------------------------------


class TestCrossSiteProtection:
    _PAYLOAD = {"file": "diagrams/00-bridge.mmd", "gestures": []}

    @staticmethod
    def _arm_pipeline(monkeypatch: pytest.MonkeyPatch) -> None:
        """把改寫器與 lint 換成「必成功」替身：若請求進了管線就會真的落盤。

        這樣能證明 403 是「在管線之前」被擋下的，不是管線剛好失敗。
        """
        monkeypatch.setattr(
            viewer_server,
            "rewrite_mmd",
            lambda cur, ges, clean_text=None: {
                "new_mmd": "flowchart LR\n  hacked[被跨站改寫]\n"
            },
        )
        monkeypatch.setattr(
            viewer_server, "lint_mmd", lambda path, **kw: {"ok": True, "error": None}
        )

    def test_cross_origin_post_403_and_no_write(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """偽 Origin（外部網頁代發）→ 403，且卷宗一字不變。"""
        self._arm_pipeline(monkeypatch)
        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                self._PAYLOAD,
                headers={"Origin": "http://evil.example"},
            )
        assert status == 403
        assert "error" in body
        assert target.read_text(encoding="utf-8") == before, "跨站請求不得動卷宗"

    def test_null_origin_post_403(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Origin: null（沙盒 iframe 等匿名來源）→ 也是「存在但不同源」，403。"""
        self._arm_pipeline(monkeypatch)
        with running_server(dossier) as base:
            status, _body = _post_json(
                base + "/api/format", self._PAYLOAD, headers={"Origin": "null"}
            )
        assert status == 403

    def test_same_origin_post_passes(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """同源 Origin（檢視器自己頁面的 fetch）→ 照常走管線。"""
        self._arm_pipeline(monkeypatch)
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format", self._PAYLOAD, headers={"Origin": base}
            )
        assert status == 200
        assert body.get("ok") is True

    def test_localhost_origin_post_passes(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """以 http://localhost:<port> 開頁面也算同源（兩種本機寫法都放行）。"""
        self._arm_pipeline(monkeypatch)
        with running_server(dossier) as base:
            port = base.rsplit(":", 1)[1]
            status, body = _post_json(
                base + "/api/format",
                self._PAYLOAD,
                headers={"Origin": f"http://localhost:{port}"},
            )
        assert status == 200
        assert body.get("ok") is True

    def test_no_origin_post_passes(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """無 Origin（curl 等非瀏覽器工具）→ 放行（既有用法不受影響）。"""
        self._arm_pipeline(monkeypatch)
        with running_server(dossier) as base:
            status, body = _post_json(base + "/api/format", self._PAYLOAD)
        assert status == 200
        assert body.get("ok") is True

    def test_bad_host_post_403_and_no_write(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """假 Host（DNS rebinding：用假網域名指到 127.0.0.1）→ 403 且不落盤。"""
        self._arm_pipeline(monkeypatch)
        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                self._PAYLOAD,
                headers={"Host": "evil.example"},
            )
        assert status == 403
        assert "error" in body
        assert target.read_text(encoding="utf-8") == before

    def test_bad_host_get_403(self, dossier: Path) -> None:
        """GET 端點同樣驗 Host：假 Host → 403（讀也不給讀）。"""
        with running_server(dossier) as base:
            status, _body = _get(
                base + "/api/diagrams", headers={"Host": "evil.example"}
            )
        assert status == 403

    def test_normal_get_passes(self, dossier: Path) -> None:
        """正常 GET（urllib 自帶正確 Host）→ 照常 200，防護不誤傷正常用法。"""
        with running_server(dossier) as base:
            status, _body = _get(base + "/api/diagrams")
        assert status == 200


# ---------------------------------------------------------------------------
# 二、啟動體驗：stdout 必印 URL 與關閉提示；自動開瀏覽器失敗不算錯
# ---------------------------------------------------------------------------


class TestStartupMessage:
    @pytest.mark.skipif(
        not _repo_mermaid_available(),
        reason="真 CLI 啟動需要瀏覽器版 mermaid（node_modules）。請在 repo 根目錄執行：npm install",
    )
    def test_stdout_contains_url_and_close_hint(self, dossier: Path) -> None:
        """CLI 啟動成功 → stdout 前兩行：「檢視器已啟動：<URL>」＋關閉提示。"""
        proc = subprocess.Popen(
            [
                sys.executable, "-u", str(_SERVER_SCRIPT),
                "--dossier", str(dossier), "--port", "0", "--no-open",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        lines: list[str] = []
        try:
            # 在背景執行緒讀兩行（readline 會阻塞；掛住時 join 逾時、測試明確失敗）
            def _read_two() -> None:
                for _ in range(2):
                    lines.append(proc.stdout.readline())

            reader = threading.Thread(target=_read_two, daemon=True)
            reader.start()
            reader.join(timeout=30)
        finally:
            proc.kill()
            proc.wait(timeout=10)
        assert len(lines) == 2, (
            f"30 秒內未印出兩行啟動訊息（stderr：{proc.stderr.read()}）"
        )
        assert "檢視器已啟動：http://127.0.0.1:" in lines[0]
        assert "關掉這個視窗" in lines[1]


class TestOpenBrowser:
    def test_open_raises_prints_hint_not_error(
        self, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
    ) -> None:
        """webbrowser.open 丟例外（無桌面環境等）→ 不炸、印手動開啟提示。"""
        def boom(url: str) -> bool:
            raise RuntimeError("沒有可用的瀏覽器")

        monkeypatch.setattr(viewer_server.webbrowser, "open", boom)
        viewer_server._open_browser("http://127.0.0.1:8765/")  # 不應 raise
        out = capsys.readouterr().out
        assert "http://127.0.0.1:8765/" in out, "失敗提示要含網址讓人手動貼"

    def test_open_returns_false_prints_hint(
        self, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
    ) -> None:
        """webbrowser.open 回 False（開不起來）→ 同樣印提示。"""
        monkeypatch.setattr(viewer_server.webbrowser, "open", lambda url: False)
        viewer_server._open_browser("http://127.0.0.1:8765/")
        assert "http://127.0.0.1:8765/" in capsys.readouterr().out

    def test_open_success_prints_nothing(
        self, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
    ) -> None:
        """開成功 → 安靜（不多嘴）。"""
        monkeypatch.setattr(viewer_server.webbrowser, "open", lambda url: True)
        viewer_server._open_browser("http://127.0.0.1:8765/")
        assert capsys.readouterr().out == ""
