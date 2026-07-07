"""tests/test_viewer_server.py — C-15 自製檢視器伺服器 unit / 整合測試。

白話：這支測試「不開瀏覽器」，只把伺服器起在一個隨機連接埠上，
用 urllib 直接打 HTTP，驗證七件事：
  1. 路徑逃逸（想讀卷宗外的檔）一律 400，讀不到。
  2. POST /api/format 走「改寫器 → 語法檢查 → 卷宗寫入」這條接力線；
     用 monkeypatch 把改寫器換成回固定值，驗證管線有把結果一路傳到底。
  3. 語法檢查（lint）失敗時，絕不落盤（檔案內容不變）。
  4. 改寫器若回一句確認問句（question），伺服器原封不動轉回前端（passthrough）。
  5. /vendor/mermaid.js 能成功供應瀏覽器版 mermaid。
  6. mermaid 的尋找邏輯不再假設「腳本一定放在 repo 裡」：從腳本位置與 cwd
     兩條路徑逐層往上找 node_modules；都找不到時錯誤訊息要列出找過的位置
     與兩種解法（易用性測試場次 5 Momo #3 的斷路 bug）。
  7. GET /api/diagram 回 JSON（content＋mtime），前端靠 mtime 輪詢偵測外部改圖。
跨站防護（Host／Origin 檢查）與啟動體驗（stdout 提示、自動開瀏覽器）的
測試拆在 tests/test_viewer_server_security.py（保持檔案小而聚焦）。

遵循 TDD：先寫這些測試（紅），再實作 viewer_server.py（綠）。
前端 HTML/JS 的互動行為由另一支 Playwright E2E 驗，不在此檔範圍。
"""
from __future__ import annotations

import json
import os
import tempfile
import threading
import time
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


@pytest.fixture
def fake_mermaid(tmp_path: Path) -> Path:
    """一個很小的假 mermaid.min.js，讓 /vendor 測試快速且不依賴真檔（3.5MB）。"""
    p = tmp_path / "mermaid.min.js"
    p.write_text("/* fake mermaid for test */\nvar mermaid={};\n", encoding="utf-8")
    return p


@contextmanager
def running_server(
    dossier_path: Path,
    mermaid_path: Path | None = None,
    viewer_dir: Path | None = None,
) -> Iterator[str]:
    """把伺服器起在隨機 port 的背景執行緒，yield base_url，結束時關閉。

    mermaid_path=None 時注入一個極小的假 mermaid.min.js：這些測試驗的是
    HTTP 端點行為，不需要真的 mermaid，這樣「沒跑過 npm install 的乾淨環境」
    （例如 CI）也能跑。真檔的探索邏輯由 TestFindMermaidJs（tmp 佈景）與
    test_find_mermaid_js_discovers_real_file（真 node_modules）專門驗。

    viewer_dir 不為 None 時覆寫伺服器的前端靜態檔目錄（build_server 預設
    寫死成 repo 的 src/jarvis/viewer/）——讓 index.html 注入測試能指向一份
    自備的最小 HTML，不依賴 repo 實際的 index.html。
    """
    with tempfile.TemporaryDirectory() as td:
        if mermaid_path is None:
            mermaid_path = Path(td) / "mermaid.min.js"
            mermaid_path.write_text(
                "/* fake mermaid for unit tests */\nvar mermaid={};\n",
                encoding="utf-8",
            )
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


def _get(url: str, headers: dict[str, str] | None = None) -> tuple[int, bytes, str]:
    """GET，回 (status, body_bytes, content_type)。4xx/5xx 不丟例外。

    headers 可注入自訂標頭（例如假 Host，模擬 DNS rebinding 攻擊）。
    """
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(), exc.headers.get("Content-Type", "")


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

    def test_registered_flag_distinguishes_orphan(self, dossier: Path) -> None:
        """registered 欄位：manifest 登記的圖為 True，只在檔案系統的孤兒圖為 False，
        讓前端能把孤兒圖標成「只能看、不能改」。"""
        with running_server(dossier) as base:
            status, body, _ct = _get(base + "/api/diagrams")
        assert status == 200
        entries = {e["file"]: e for e in json.loads(body.decode("utf-8"))}
        assert entries["diagrams/00-bridge.mmd"]["registered"] is True
        assert entries["diagrams/extra.mmd"]["registered"] is False

    def test_get_diagram_returns_mmd_content(self, dossier: Path) -> None:
        """回 JSON 信封：content 是 .mmd 原文，供前端餵給 mermaid。"""
        with running_server(dossier) as base:
            status, body, ct = _get(
                base + "/api/diagram?file=diagrams/00-bridge.mmd"
            )
        assert status == 200
        assert "application/json" in ct.lower()
        data = json.loads(body.decode("utf-8"))
        assert data["file"] == "diagrams/00-bridge.mmd"
        assert "flowchart" in data["content"]


# ---------------------------------------------------------------------------
# 3. POST /api/format 接力：rewrite → lint → dossier
# ---------------------------------------------------------------------------


class TestFormatPipeline:
    def test_orphan_format_rejected_before_rewrite(
        self, dossier: Path, monkeypatch
    ) -> None:
        """孤兒圖（在 diagrams/ 但沒登記進 manifest）POST /api/format：
        在跑改寫器這條昂貴管線「之前」就以白話 error 擋下，改寫器完全不被呼叫。"""
        def boom_rewrite(current_mmd, gestures, clean_text=None):
            raise AssertionError("孤兒圖不該進到改寫器（應在管線前就被擋下）")

        monkeypatch.setattr(viewer_server, "rewrite_mmd", boom_rewrite)

        target = dossier / "diagrams" / "extra.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/extra.mmd", "gestures": [
                    {"kind": "connect", "from": "a", "to": "b", "confidence": 0.9}
                ]},
            )
        assert status == 200
        assert "error" in body and "ok" not in body
        assert "只能看" in body["error"], "要用白話講清楚「只能看不能改」"
        assert "catalogId" not in body["error"], "錯誤訊息不露術語"
        assert target.read_text(encoding="utf-8") == before, "孤兒圖一字不得動"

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
# 3.4 裁決 C（2026-07-04）：style 手勢走「同一條」/api/format 管線
#     白話：檢視器工具列的「主題」「方向」不開新端點，跟塗鴉手勢共用接力線
#     （真改寫器 → lint → 卷宗寫入），值寫進 .mmd 文字源、可版控。
# ---------------------------------------------------------------------------


class TestStyleGesturePipeline:
    @staticmethod
    def _lint_ok(path, **kw):
        return {"ok": True, "error": None}

    def test_theme_gesture_writes_init_into_file(
        self, dossier: Path, monkeypatch
    ) -> None:
        """style/theme 經真改寫器落盤：圖首多出一行 %%{init: ...}%%。"""
        monkeypatch.setattr(viewer_server, "lint_mmd", self._lint_ok)
        target = dossier / "diagrams" / "00-bridge.mmd"
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [
                    {"kind": "style", "property": "theme",
                     "value": "calm", "confidence": 1.0}
                ]},
            )
        assert status == 200
        assert body.get("ok") is True
        first_line = target.read_text(encoding="utf-8").splitlines()[0]
        assert first_line.startswith("%%{init:")
        assert '"theme"' in first_line

    def test_direction_gesture_flips_header(
        self, dossier: Path, monkeypatch
    ) -> None:
        """style/direction 經真改寫器落盤：flowchart 標頭的方向 token 換新。"""
        monkeypatch.setattr(viewer_server, "lint_mmd", self._lint_ok)
        target = dossier / "diagrams" / "00-bridge.mmd"
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [
                    {"kind": "style", "property": "direction",
                     "value": "TB", "confidence": 1.0}
                ]},
            )
        assert status == 200
        assert body.get("ok") is True
        text = target.read_text(encoding="utf-8")
        assert "flowchart TB" in text
        assert "flowchart LR" not in text

    def test_unknown_theme_returns_error_and_keeps_file(
        self, dossier: Path, monkeypatch
    ) -> None:
        """未知主題 → 改寫器拒絕、回 error、檔案一字不動（fail-closed）。"""
        monkeypatch.setattr(viewer_server, "lint_mmd", self._lint_ok)
        target = dossier / "diagrams" / "00-bridge.mmd"
        before = target.read_text(encoding="utf-8")
        with running_server(dossier) as base:
            status, body = _post_json(
                base + "/api/format",
                {"file": "diagrams/00-bridge.mmd", "gestures": [
                    {"kind": "style", "property": "theme",
                     "value": "neon", "confidence": 1.0}
                ]},
            )
        assert status == 200
        assert "error" in body and "ok" not in body
        assert target.read_text(encoding="utf-8") == before


# ---------------------------------------------------------------------------
# 3.5 /api/diagram 的 mtime 欄位（前端輪詢「圖被外部改了沒」的依據）
# ---------------------------------------------------------------------------


class TestDiagramMtime:
    _URL = "/api/diagram?file=diagrams/00-bridge.mmd"

    def test_response_carries_numeric_mtime(self, dossier: Path) -> None:
        """回應要帶 mtime（檔案最後修改時間，秒），前端拿它比對新舊。"""
        with running_server(dossier) as base:
            status, body, _ct = _get(base + self._URL)
        assert status == 200
        data = json.loads(body.decode("utf-8"))
        assert isinstance(data.get("mtime"), (int, float))
        assert data["mtime"] > 0

    def test_mtime_changes_after_external_edit(self, dossier: Path) -> None:
        """外部 CLI 改了檔（模擬口述改圖）→ 再問一次 /api/diagram，mtime 要不同。"""
        target = dossier / "diagrams" / "00-bridge.mmd"
        with running_server(dossier) as base:
            _s, body1, _ = _get(base + self._URL)
            m1 = json.loads(body1.decode("utf-8"))["mtime"]
            # 模擬外部改圖：改內容並把 mtime 往後撥 5 秒（避免檔案系統時間解析度造成同值）
            target.write_text(_BRIDGE_MMD + "  c1 --> g1\n", encoding="utf-8")
            os.utime(target, (time.time(), m1 + 5))
            _s, body2, _ = _get(base + self._URL)
            data2 = json.loads(body2.decode("utf-8"))
        assert data2["mtime"] != m1
        assert "c1 --> g1" in data2["content"]


# ---------------------------------------------------------------------------
# 3.6 mermaid 尋找邏輯（Momo #3：技能佈署後不能假設「腳本在 repo 裡」）
# ---------------------------------------------------------------------------


def _plant_mermaid(root: Path) -> Path:
    """在 root 底下種一個假的瀏覽器版 mermaid（標準位置），回傳該檔路徑。"""
    p = root / "node_modules" / "mermaid" / "dist" / "mermaid.min.js"
    p.parent.mkdir(parents=True)
    p.write_text("/* fake mermaid */\nvar mermaid={};\n", encoding="utf-8")
    return p


class TestFindMermaidJs:
    def test_walks_up_from_script_dir(self, tmp_path: Path) -> None:
        """情境①：腳本位置的上層有 node_modules → 逐層往上要找得到。"""
        proj = tmp_path / "proj"
        planted = _plant_mermaid(proj)
        script_dir = proj / "tools" / "deep" / "scripts"  # 腳本埋在專案的深層
        script_dir.mkdir(parents=True)
        unrelated_cwd = tmp_path / "elsewhere"
        unrelated_cwd.mkdir()

        found = viewer_server.find_mermaid_js(
            script_dir=script_dir, cwd=unrelated_cwd
        )
        assert found == planted

    def test_walks_up_from_cwd_when_script_dir_has_none(
        self, tmp_path: Path
    ) -> None:
        """情境②（Momo 的實況）：腳本佈署在 .claude/skills/jarvis/ 底下（那裡沒有
        node_modules），但使用者是「站在裝過 mermaid-cli 的專案裡」執行的 →
        要能沿 cwd 往上找到專案根的 mermaid。"""
        skill_scripts = tmp_path / "home" / ".claude" / "skills" / "jarvis" / "scripts"
        skill_scripts.mkdir(parents=True)
        proj = tmp_path / "proj"
        planted = _plant_mermaid(proj)
        cwd = proj / "sub" / "dir"  # 在專案的子目錄執行也要能往上找到
        cwd.mkdir(parents=True)

        found = viewer_server.find_mermaid_js(script_dir=skill_scripts, cwd=cwd)
        assert found == planted

    def test_missing_everywhere_message_lists_locations_and_two_fixes(
        self, tmp_path: Path
    ) -> None:
        """情境③：兩條路徑都找不到 → 錯誤訊息要（a）列出從哪裡找起、
        （b）給兩種解法：換到裝過 mermaid-cli 的專案根執行，或
        npm i -D @mermaid-js/mermaid-cli。不准再誤導人去跑 npm install。"""
        script_dir = tmp_path / "home" / ".claude" / "skills" / "jarvis" / "scripts"
        script_dir.mkdir(parents=True)
        cwd = tmp_path / "empty-project"
        cwd.mkdir()

        with pytest.raises(RuntimeError) as exc_info:
            viewer_server.find_mermaid_js(script_dir=script_dir, cwd=cwd)
        msg = str(exc_info.value)
        # （a）找過的位置：兩個起點都要講出來
        assert str(script_dir.resolve()) in msg
        assert str(cwd.resolve()) in msg
        # （b）兩種解法都要在
        assert "npm i -D @mermaid-js/mermaid-cli" in msg
        assert "專案根目錄" in msg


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

    @pytest.mark.skipif(
        not _repo_mermaid_available(),
        reason="瀏覽器版 mermaid 未安裝（node_modules）。請在 repo 根目錄執行：npm install",
    )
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


# ---------------------------------------------------------------------------
# 6. GET / 注入真實重啟指令（前端連線中斷橫幅寫死路徑會誤導人）
# ---------------------------------------------------------------------------


class TestRestartCommandInjection:
    """伺服器供應 index.html 時，把 __RESTART_CMD__ 占位符換成真實重啟指令。

    這些測試自備一份最小 index.html（含占位符），不依賴 repo 實際的 index.html——
    真檔由另一位工程師維護，且此契約要與它解耦。
    """

    @staticmethod
    def _make_viewer_dir(tmp_path: Path, body: str) -> Path:
        viewer_dir = tmp_path / "viewer"
        viewer_dir.mkdir()
        (viewer_dir / "index.html").write_text(body, encoding="utf-8")
        return viewer_dir

    def test_token_replaced_with_real_restart_command(
        self, dossier: Path, tmp_path: Path
    ) -> None:
        """GET / 回 200 text/html，body 含真實卷宗路徑與 --port／--dossier，
        且占位符 __RESTART_CMD__ 已消失。"""
        viewer_dir = self._make_viewer_dir(
            tmp_path,
            '<!doctype html><canvas></canvas>\n'
            '<code id="restart-cmd">__RESTART_CMD__</code>\n',
        )
        with running_server(dossier, viewer_dir=viewer_dir) as base:
            status, body, ct = _get(base + "/")
        assert status == 200
        assert "text/html" in ct
        text = body.decode("utf-8")
        assert "__RESTART_CMD__" not in text, "占位符應已被換掉"
        assert str(dossier.resolve()) in text, "應填入真實卷宗絕對路徑"
        assert "--dossier" in text and "--port" in text
        assert "python " in text

    def test_html_escaped_and_paths_quoted_with_special_chars(
        self, tmp_path: Path
    ) -> None:
        """卷宗路徑含 & 與空白（Windows 上都合法）→ 指令要跳脫、路徑要加引號。

        判準要真的咬得住：卷宗資料夾故意取名「a&b 卷宗」——
          ① html.escape 有做：頁面出現 a&amp;b（拿掉跳脫這條就會亮紅燈）；
          ② 注入區塊不得有生的 & 或 <（防 XSS 的安全網真的在）；
          ③ 路徑加了雙引號（跳脫成 &quot;）：含空白的路徑貼進終端機才不會斷掉。"""
        spiky = tmp_path / "a&b 卷宗"
        spiky.mkdir()
        viewer_dir = self._make_viewer_dir(
            tmp_path,
            '<code id="restart-cmd">__RESTART_CMD__</code>',
        )
        with running_server(spiky, viewer_dir=viewer_dir) as base:
            status, body, _ct = _get(base + "/")
        assert status == 200
        text = body.decode("utf-8")
        injected = text.split('id="restart-cmd">', 1)[1].split("</code>", 1)[0]
        assert "a&amp;b 卷宗" in injected, "特殊字元應經 html.escape 跳脫"
        assert "a&b" not in injected, "不得殘留未跳脫的 &"
        assert "<" not in injected, "不得帶入生的角括號"
        # 路徑加雙引號（在 HTML 裡呈現為 &quot;）：含空白的路徑才能整段複製執行
        assert injected.count("&quot;") >= 4, "腳本與卷宗路徑都應以雙引號包住"

    def test_missing_token_serves_unchanged(
        self, dossier: Path, tmp_path: Path
    ) -> None:
        """舊版 HTML 沒有占位符 → 原樣送出（fail-open，不擋既有頁面）。"""
        original = "<!doctype html><canvas></canvas><p>no token here</p>"
        viewer_dir = self._make_viewer_dir(tmp_path, original)
        with running_server(dossier, viewer_dir=viewer_dir) as base:
            status, body, ct = _get(base + "/")
        assert status == 200
        assert "text/html" in ct
        assert body.decode("utf-8") == original
