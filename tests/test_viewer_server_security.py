"""tests/test_viewer_server_security.py — 檢視器跨站防護與啟動體驗測試。

白話：這支測試補兩塊（自 test_viewer_server.py 拆出，保持檔案小而聚焦）：

一、跨站防護（郭老師發現的風險）：
    檢視器伺服器雖然只綁本機（127.0.0.1），但你逛到的惡意網頁可以叫
    「你的瀏覽器」代發 POST 到 127.0.0.1 來改寫你的卷宗（drive-by）。
    瀏覽器發跨站請求時一定會帶 Origin 標頭，所以伺服器的規則是：
      - Origin 存在但主機名不是本機 → 403（擋掉外部網頁代發）；
      - 無 Origin（curl 等非瀏覽器工具）→ 放行（既有用法不受影響）；
      - 每個請求（含 GET）另驗 Host 標頭的主機名必須是本機——擋掉
        「用假網域名指到 127.0.0.1」的 DNS rebinding 繞法。
    比對規則（詳見 spec/07 §7.4）：Host 只驗主機名（不分大小寫、不驗
    埠號——擋 rebinding 只需要主機名，驗埠號反而誤殺 ssh 轉發埠、IDE
    自動轉埠、預設埠 80 省略「:80」）；Origin 除了主機名是本機，埠號
    還必須等於這次請求 Host 的埠號——Host 驗「送去哪」、Origin 驗「誰
    發的」，少了埠號比對，本機別的埠上的網頁就能代發改寫。

二、啟動體驗：
    CLI 啟動成功時 stdout 必印兩行——「檢視器已啟動：<URL>」與
    「（關掉這個視窗＝關掉檢視器）」；自動開瀏覽器失敗不算錯，
    印一句手動開啟的提示即可。
"""
from __future__ import annotations

import subprocess
import sys
import threading
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
import viewer_server
from viewer_helpers import get as _get
from viewer_helpers import post_json as _post_json
from viewer_helpers import repo_mermaid_available as _repo_mermaid_available
from viewer_helpers import running_server

_SERVER_SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "src" / "jarvis" / "scripts" / "viewer_server.py"
)

# dossier fixture（一張登記在案的 bridge 圖 ＋ 一張孤兒圖）定義在 conftest.py，
# 供本檔與 test_viewer_server.py 共用。本檔的斷言只驗跨站防護與啟動體驗，
# 不依賴卷宗裡有沒有孤兒圖，故沿用共用版即可，不必自備精簡版。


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
            status, _body, _ct = _get(
                base + "/api/diagrams", headers={"Host": "evil.example"}
            )
        assert status == 403

    def test_bad_host_with_matching_port_still_403(self, dossier: Path) -> None:
        """假網域名就算帶著正確埠號也照擋——rebinding 防護看的是主機名。"""
        with running_server(dossier) as base:
            port = base.rsplit(":", 1)[1]
            status, _body, _ct = _get(
                base + "/api/diagrams", headers={"Host": f"evil.example:{port}"}
            )
        assert status == 403

    def test_normal_get_passes(self, dossier: Path) -> None:
        """正常 GET（urllib 自帶正確 Host）→ 照常 200，防護不誤傷正常用法。"""
        with running_server(dossier) as base:
            status, _body, _ct = _get(base + "/api/diagrams")
        assert status == 200

    # ── 防護不誤殺的合法變體（回歸：埠號、大小寫、預設埠都不該被 403）────────

    def test_forwarded_port_host_passes(self, dossier: Path) -> None:
        """ssh -L／IDE 轉發埠：Host 帶「別的埠號」仍是本機 → 放行。"""
        with running_server(dossier) as base:
            status, _body, _ct = _get(
                base + "/api/diagrams", headers={"Host": "localhost:9"}
            )
        assert status == 200

    def test_host_without_port_passes(self, dossier: Path) -> None:
        """預設埠（80）時瀏覽器會省略「:80」：Host 沒帶埠號 → 放行。"""
        with running_server(dossier) as base:
            status, _body, _ct = _get(
                base + "/api/diagrams", headers={"Host": "127.0.0.1"}
            )
        assert status == 200

    def test_host_case_insensitive(self, dossier: Path) -> None:
        """HTTP 規定 host 名不分大小寫：LOCALHOST 也放行。"""
        with running_server(dossier) as base:
            port = base.rsplit(":", 1)[1]
            status, _body, _ct = _get(
                base + "/api/diagrams", headers={"Host": f"LOCALHOST:{port}"}
            )
        assert status == 200

    def test_forwarded_port_origin_post_passes(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """轉發埠開的頁面送整理 → 照常走管線。

        模擬 ssh -L／IDE 轉埠：頁面開在轉發埠上，它發的請求 Host 與
        Origin 天生帶同一個轉發埠（與伺服器實際綁定埠不同）——放行。
        """
        self._arm_pipeline(monkeypatch)
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                self._PAYLOAD,
                headers={"Host": "localhost:9", "Origin": "http://localhost:9"},
            )
        assert status == 200
        assert body.get("ok") is True

    def test_other_local_port_origin_post_403_and_no_write(
        self, dossier: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """本機「別的埠」上的網頁代發（Origin 埠號對不上請求入口）→ 403 且不落盤。

        攻擊情境：埠 3000 的 dev server 頁面載到惡意 JS，對檢視器發
        fetch——Host 是真目標（fetch 偽造不了）、Origin 主機名也是
        localhost，唯一對不上的是埠號。少了埠號比對這裡就會被改寫。
        """
        self._arm_pipeline(monkeypatch)
        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                self._PAYLOAD,
                headers={"Origin": "http://localhost:3000"},
            )
        assert status == 403
        assert "error" in body
        assert target.read_text(encoding="utf-8") == before, "本機他埠網頁不得動卷宗"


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
