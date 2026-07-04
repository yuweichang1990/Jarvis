"""tests/test_viewer_server.py — C-15 自製檢視器伺服器 unit / 整合測試。

白話：這支測試「不開瀏覽器」，只把伺服器起在一個隨機連接埠上，
用 urllib 直接打 HTTP，驗證五件事：
  1. 路徑逃逸（想讀卷宗外的檔）一律 400，讀不到。
  2. POST /api/format 走「改寫器 → 語法檢查 → 卷宗寫入」這條接力線；
     用 monkeypatch 把改寫器換成回固定值，驗證管線有把結果一路傳到底。
  3. 語法檢查（lint）失敗時，絕不落盤（檔案內容不變）。
  4. 改寫器若回一句確認問句（question），伺服器原封不動轉回前端（passthrough）。
  5. /vendor/mermaid.js 能成功供應瀏覽器版 mermaid。

遵循 TDD：先寫這些測試（紅），再實作 viewer_server.py（綠）。
前端 HTML/JS 的互動行為由另一支 Playwright E2E 驗，不在此檔範圍。
"""
from __future__ import annotations

import json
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

FIXTURES = Path(__file__).resolve().parent / "fixtures"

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

_EXTRA_MMD = "flowchart TD\n  a[只存在於檔案系統，不在 manifest]\n"


# ---------------------------------------------------------------------------
# 共用 fixture 與工具
# ---------------------------------------------------------------------------


@pytest.fixture
def dossier(tmp_path: Path) -> Path:
    """建立一份最小卷宗：一張登記在案的 bridge 圖 ＋ 一張只在檔案系統的孤兒圖。"""
    d = tmp_path / "demo"
    (d / "diagrams").mkdir(parents=True)
    (d / ".design").mkdir(parents=True)

    (d / "diagrams" / "00-bridge.mmd").write_text(_BRIDGE_MMD, encoding="utf-8")
    (d / "diagrams" / "extra.mmd").write_text(_EXTRA_MMD, encoding="utf-8")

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


@pytest.fixture
def fake_mermaid(tmp_path: Path) -> Path:
    """一個很小的假 mermaid.min.js，讓 /vendor 測試快速且不依賴真檔（3.5MB）。"""
    p = tmp_path / "mermaid.min.js"
    p.write_text("/* fake mermaid for test */\nvar mermaid={};\n", encoding="utf-8")
    return p


@contextmanager
def running_server(
    dossier_path: Path, mermaid_path: Path | None = None
) -> Iterator[str]:
    """把伺服器起在隨機 port 的背景執行緒，yield base_url，結束時關閉。"""
    srv: ThreadingHTTPServer = viewer_server.build_server(
        str(dossier_path), port=0, mermaid_path=mermaid_path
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


def _get(url: str) -> tuple[int, bytes, str]:
    """GET，回 (status, body_bytes, content_type)。4xx/5xx 不丟例外。"""
    try:
        with urllib.request.urlopen(url, timeout=10) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), exc.headers.get("Content-Type", "")


def _post_json(url: str, payload: dict) -> tuple[int, dict]:
    """POST JSON，回 (status, 解析後的 JSON body)。4xx/5xx 不丟例外。"""
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url, data=data, method="POST",
        headers={"Content-Type": "application/json"},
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
# 1. 路徑逃逸 → 400（fail-closed）
# ---------------------------------------------------------------------------


class TestPathEscape:
    def test_get_diagram_dotdot_escape_400(self, dossier: Path) -> None:
        with running_server(dossier) as base:
            status, _body, _ct = _get(base + "/api/diagram?file=../../secret.txt")
        assert status == 400

    def test_get_diagram_absolute_path_400(self, dossier: Path) -> None:
        with running_server(dossier) as base:
            status, _body, _ct = _get(
                base + "/api/diagram?file=/etc/passwd"
            )
        assert status == 400

    def test_format_escape_file_400_and_no_write(self, dossier: Path) -> None:
        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, _body = _post_json(
                base + "/api/format",
                {"file": "../escape.mmd", "gestures": []},
            )
        assert status == 400
        assert target.read_text(encoding="utf-8") == before, "逃逸請求不得動任何檔"


# ---------------------------------------------------------------------------
# 2. GET /api/diagrams（manifest ∪ diagrams/*.mmd）與 /api/diagram 內容
# ---------------------------------------------------------------------------


class TestDiagramListing:
    def test_lists_union_of_manifest_and_files(self, dossier: Path) -> None:
        with running_server(dossier) as base:
            status, body, _ct = _get(base + "/api/diagrams")
        assert status == 200
        entries = json.loads(body.decode("utf-8"))
        files = {e["file"] for e in entries}
        assert "diagrams/00-bridge.mmd" in files, "manifest 登記的圖要在清單裡"
        assert "diagrams/extra.mmd" in files, "只在檔案系統的 .mmd 也要被聯集進來"

    def test_manifest_entry_carries_name_and_note(self, dossier: Path) -> None:
        with running_server(dossier) as base:
            status, body, _ct = _get(base + "/api/diagrams")
        entries = {e["file"]: e for e in json.loads(body.decode("utf-8"))}
        bridge = entries["diagrams/00-bridge.mmd"]
        assert bridge.get("name") == "開場橋接圖"
        assert "近似" in (bridge.get("approxNote") or "")

    def test_get_diagram_returns_mmd_content(self, dossier: Path) -> None:
        with running_server(dossier) as base:
            status, body, _ct = _get(
                base + "/api/diagram?file=diagrams/00-bridge.mmd"
            )
        assert status == 200
        assert "flowchart" in body.decode("utf-8")


# ---------------------------------------------------------------------------
# 3. POST /api/format 接力：rewrite → lint → dossier
# ---------------------------------------------------------------------------


class TestFormatPipeline:
    def test_question_passthrough(self, dossier: Path, monkeypatch) -> None:
        """改寫器回 question（歧義先問）→ 伺服器原封轉回、且不落盤。"""
        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")

        def fake_rewrite(current_mmd, gestures, clean_text=None):
            return {"question": "我理解成把 G 連到 C，對嗎？"}

        monkeypatch.setattr(viewer_server, "rewrite_mmd", fake_rewrite)

        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [
                    {"kind": "connect", "from": "G", "to": "C", "confidence": 0.3}
                ]},
            )
        assert status == 200
        assert body.get("question") == "我理解成把 G 連到 C，對嗎？"
        assert "ok" not in body and "new_mmd" not in body
        assert target.read_text(encoding="utf-8") == before, "question 分支不得落盤"

    def test_success_relays_to_dossier(self, dossier: Path, monkeypatch) -> None:
        """改寫器回 new_mmd、lint 過 → 經卷宗寫入器更新該圖、回 {ok, new_mmd}。"""
        new_mmd = "flowchart LR\n  G[目標] --> C[系統]\n  X[新增節點]\n"

        def fake_rewrite(current_mmd, gestures, clean_text=None):
            return {"new_mmd": new_mmd}

        def fake_lint(path, **kw):
            return {"ok": True, "error": None}

        monkeypatch.setattr(viewer_server, "rewrite_mmd", fake_rewrite)
        monkeypatch.setattr(viewer_server, "lint_mmd", fake_lint)

        target = dossier / "diagrams" / "00-bridge.mmd"
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [
                    {"kind": "connect", "from": "G", "to": "C", "confidence": 0.9}
                ]},
            )
        assert status == 200
        assert body.get("ok") is True
        assert body.get("new_mmd") == new_mmd
        # 經卷宗寫入器真的把新內容寫回該圖
        assert target.read_text(encoding="utf-8") == new_mmd
        # README 也應被卷宗寫入器重生
        assert (dossier / "README.md").exists()

    def test_lint_failure_does_not_persist(self, dossier: Path, monkeypatch) -> None:
        """lint 失敗 → 回 {error}，且原圖內容一字不變（不落盤半套）。"""
        def fake_rewrite(current_mmd, gestures, clean_text=None):
            return {"new_mmd": "這是壞掉的 mermaid 內容"}

        def fake_lint(path, **kw):
            return {"ok": False, "error": "Parse error on line 1"}

        monkeypatch.setattr(viewer_server, "rewrite_mmd", fake_rewrite)
        monkeypatch.setattr(viewer_server, "lint_mmd", fake_lint)

        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [
                    {"kind": "connect", "from": "G", "to": "C", "confidence": 0.9}
                ]},
            )
        assert status == 200
        assert "error" in body
        assert "ok" not in body
        assert target.read_text(encoding="utf-8") == before, "lint 失敗不得落盤"

    def test_untrusted_text_goes_through_sanitizer(
        self, dossier: Path, monkeypatch
    ) -> None:
        """不變式 15：POST 帶的 text 先過清洗通道，改寫器拿到的是清洗後文字。"""
        seen: dict = {}

        def fake_rewrite(current_mmd, gestures, clean_text=None):
            seen["clean_text"] = clean_text
            return {"question": "確認一下？"}

        monkeypatch.setattr(viewer_server, "rewrite_mmd", fake_rewrite)

        # 內含控制字元，清洗通道應移除
        dirty = "信任模組\x07\x00"
        with running_server(dossier) as base:
            _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [], "text": dirty},
            )
        assert seen["clean_text"] == "信任模組", "改寫器應拿到清洗後（去控制字元）的文字"


# ---------------------------------------------------------------------------
# 4. /vendor/mermaid.js 供應
# ---------------------------------------------------------------------------


class TestVendorMermaid:
    def test_serves_injected_mermaid(self, dossier: Path, fake_mermaid: Path) -> None:
        with running_server(dossier, mermaid_path=fake_mermaid) as base:
            status, body, ct = _get(base + "/vendor/mermaid.js")
        assert status == 200
        assert b"mermaid" in body
        assert "javascript" in ct.lower()

    def test_find_mermaid_js_discovers_real_file(self) -> None:
        """啟動時的探索邏輯能在 repo node_modules 找到真的 mermaid。"""
        p = viewer_server.find_mermaid_js()
        assert p.exists()
        assert p.name.startswith("mermaid")

    def test_build_server_raises_when_mermaid_missing(
        self, dossier: Path, monkeypatch
    ) -> None:
        """找不到 mermaid → 啟動時報錯（fail-closed），訊息講怎麼裝。"""
        def _boom() -> Path:
            raise RuntimeError("找不到 mermaid；請執行 npm install")

        monkeypatch.setattr(viewer_server, "find_mermaid_js", _boom)
        with pytest.raises(RuntimeError):
            viewer_server.build_server(str(dossier), port=0)


# ---------------------------------------------------------------------------
# 5. GET / → 檢視器頁
# ---------------------------------------------------------------------------


class TestIndexPage:
    def test_root_serves_html(self, dossier: Path) -> None:
        with running_server(dossier) as base:
            status, body, ct = _get(base + "/")
        assert status == 200
        assert "text/html" in ct
        assert b"<canvas" in body or b"canvas" in body.lower()
