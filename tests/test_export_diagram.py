"""快贏 A：圖匯出 PNG/SVG（export_diagram）測試。

白話導讀
--------
易用性測試 6/6 位受測者都許願「圖能不能存成圖片」——.mmd 純文字檔
對要貼簡報、README、LINE 的人是斷頭產出（sessions/1~6 friction-log）。
export_diagram.py 用 mmdc（mermaid-cli）把 .mmd 真渲染成 PNG／SVG。

測試策略
--------
  - 快測試（不需要 mmdc）：來源蒐集、假 mmdc 注入驗證參數與 fail-closed、
    CLI 的 exit 2 路徑。任何環境都會跑。
  - 慢測試（@pytest.mark.slow）：真的用 mmdc 渲染（headless browser），
    環境沒裝 mmdc 時個別 skip，不影響快測試。
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加入 sys.path
import export_diagram

# ──────────────────────────────────────────────────────────────────────────────
# 共用常數與環境偵測
# ──────────────────────────────────────────────────────────────────────────────
REPO_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = REPO_ROOT / "tests" / "fixtures"
GOOD_MMD = FIXTURES / "good-bridge.mmd"
BAD_MMD = FIXTURES / "bad-syntax.mmd"

IS_WINDOWS = sys.platform == "win32"
_LOCAL_MMDC = REPO_ROOT / "node_modules" / ".bin" / ("mmdc.cmd" if IS_WINDOWS else "mmdc")


def _mmdc_available() -> bool:
    """偵測 mmdc 是否可用（本地 node_modules 或 npx）。"""
    if _LOCAL_MMDC.exists():
        return True
    return shutil.which("npx") is not None


# 真渲染測試共用的 skip 條件（只跳慢測試，快測試照跑）
needs_mmdc = pytest.mark.skipif(
    not _mmdc_available(),
    reason="mmdc（mermaid-cli）未安裝。請在 repo 根目錄執行：npm install",
)


# ──────────────────────────────────────────────────────────────────────────────
# 假 mmdc：一支小 python 腳本，記錄收到的參數並（依情境）寫出輸出檔。
# 用來做「不啟動瀏覽器」的決定性單元測試。
# ──────────────────────────────────────────────────────────────────────────────

_FAKE_MMDC_OK = """\
import json, sys
from pathlib import Path
args = sys.argv[1:]
out = args[args.index("-o") + 1]
Path(out).write_bytes(b"fake-image-bytes")
log = Path(sys.argv[0]).parent / "calls.jsonl"
with log.open("a", encoding="utf-8") as f:
    f.write(json.dumps(args, ensure_ascii=False) + "\\n")
"""

_FAKE_MMDC_FAIL = """\
import sys
print("Parse error on line 2", file=sys.stderr)
sys.exit(1)
"""

# exit 0 但完全不寫輸出檔——用來驗證 fail-closed（不能只看 exit code）
_FAKE_MMDC_SILENT = """\
import sys
sys.exit(0)
"""


def _make_fake_mmdc(tmp_path: Path, source: str) -> list[str]:
    """把假 mmdc 腳本落地到 tmp，回傳可注入的 mmdc_cmd 清單。"""
    script = tmp_path / "fake_mmdc.py"
    script.write_text(source, encoding="utf-8")
    return [sys.executable, str(script)]


def _read_calls(tmp_path: Path) -> list[list[str]]:
    """讀回假 mmdc 記錄的每次呼叫參數。"""
    log = tmp_path / "calls.jsonl"
    if not log.exists():
        return []
    return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]


# ──────────────────────────────────────────────────────────────────────────────
# 1. 來源蒐集：單檔 vs 卷宗
# ──────────────────────────────────────────────────────────────────────────────


class TestCollectSources:
    """collect_sources：把 CLI 收到的路徑變成要匯出的 .mmd 清單。"""

    def test_single_mmd_file_returns_itself(self) -> None:
        """給單一 .mmd 檔 → 清單裡就只有它。"""
        assert export_diagram.collect_sources(GOOD_MMD) == [GOOD_MMD]

    def test_dossier_dir_collects_diagrams_subdir(self, tmp_path: Path) -> None:
        """給卷宗路徑 → 蒐集 diagrams/ 底下全部 .mmd（排序穩定）。"""
        diagrams = tmp_path / "diagrams"
        diagrams.mkdir()
        b = diagrams / "b-flow.mmd"
        a = diagrams / "a-context.mmd"
        for f in (a, b):
            f.write_text(GOOD_MMD.read_text(encoding="utf-8"), encoding="utf-8")
        # 卷宗裡的非圖檔不應被撈進來
        (tmp_path / "intent.md").write_text("# intent", encoding="utf-8")
        assert export_diagram.collect_sources(tmp_path) == [a, b]

    def test_dir_with_direct_mmd_files(self, tmp_path: Path) -> None:
        """直接指到裝 .mmd 的資料夾（例如 diagrams/ 本身）也要能匯。"""
        f = tmp_path / "only.mmd"
        f.write_text(GOOD_MMD.read_text(encoding="utf-8"), encoding="utf-8")
        assert export_diagram.collect_sources(tmp_path) == [f]

    def test_dir_without_any_mmd_raises(self, tmp_path: Path) -> None:
        """資料夾裡一張圖都沒有 → ValueError（fail-closed，不默默印 0 行）。"""
        with pytest.raises(ValueError):
            export_diagram.collect_sources(tmp_path)

    def test_nonexistent_path_raises(self, tmp_path: Path) -> None:
        """路徑不存在 → ValueError。"""
        with pytest.raises(ValueError):
            export_diagram.collect_sources(tmp_path / "no-such-thing")

    def test_non_mmd_file_raises(self, tmp_path: Path) -> None:
        """單檔但不是 .mmd → ValueError（不假裝能匯）。"""
        f = tmp_path / "note.md"
        f.write_text("# not a diagram", encoding="utf-8")
        with pytest.raises(ValueError):
            export_diagram.collect_sources(f)


# ──────────────────────────────────────────────────────────────────────────────
# 2. 匯出核心（注入假 mmdc，決定性、不開瀏覽器）
# ──────────────────────────────────────────────────────────────────────────────


class TestExportWithFakeMmdc:
    """export_one：對 mmdc 的呼叫參數與 fail-closed 判定。"""

    def test_png_export_ok_and_output_path(self, tmp_path: Path) -> None:
        """成功匯出 → ok=True，輸出檔名 = <來源檔名>.png，放在 --out 目錄。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_OK)
        out_dir = tmp_path / "out"
        result = export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=out_dir, mmdc_cmd=fake
        )
        assert result["ok"] is True, f"預期成功，實際：{result}"
        assert result["error"] is None
        assert result["output"] == out_dir / "good-bridge.png"
        assert (out_dir / "good-bridge.png").stat().st_size > 0

    def test_png_passes_scale_flag(self, tmp_path: Path) -> None:
        """png 匯出要把 --scale 轉成 mmdc 的 -s 參數（預設 2）。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_OK)
        export_diagram.export_one(GOOD_MMD, fmt="png", out_dir=tmp_path, mmdc_cmd=fake)
        calls = _read_calls(tmp_path)
        assert len(calls) == 1
        args = calls[0]
        assert "-s" in args, f"png 匯出應帶 -s，實際參數：{args}"
        assert args[args.index("-s") + 1] == "2"

    def test_png_custom_scale(self, tmp_path: Path) -> None:
        """--scale 3 → mmdc 收到 -s 3。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_OK)
        export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=tmp_path, scale=3, mmdc_cmd=fake
        )
        args = _read_calls(tmp_path)[0]
        assert args[args.index("-s") + 1] == "3"

    def test_svg_omits_scale_flag(self, tmp_path: Path) -> None:
        """svg 是向量格式，用不到清晰度倍率 → 不帶 -s。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_OK)
        result = export_diagram.export_one(
            GOOD_MMD, fmt="svg", out_dir=tmp_path, mmdc_cmd=fake
        )
        assert result["ok"] is True
        assert result["output"] == tmp_path / "good-bridge.svg"
        args = _read_calls(tmp_path)[0]
        assert "-s" not in args, f"svg 匯出不應帶 -s，實際參數：{args}"

    def test_failing_mmdc_reports_error(self, tmp_path: Path) -> None:
        """mmdc 匯出失敗（exit 1）→ ok=False，error 帶一行摘要。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_FAIL)
        result = export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=tmp_path, mmdc_cmd=fake
        )
        assert result["ok"] is False
        assert result["error"] and "Parse error" in result["error"]

    def test_exit_zero_without_output_is_failure(self, tmp_path: Path) -> None:
        """mmdc exit 0 但沒寫出檔案 → 仍判失敗（fail-closed，不只看 exit code）。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_SILENT)
        result = export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=tmp_path, mmdc_cmd=fake
        )
        assert result["ok"] is False
        assert result["error"]

    def test_stale_output_does_not_mask_silent_failure(self, tmp_path: Path) -> None:
        """上次成功的舊檔還在＋mmdc 靜默失敗 → 不得被舊檔騙過而誤報 OK。

        重匯是最常見的工作流程（改完圖再匯一次），輸出檔幾乎一定已存在；
        fail-closed 的非空檢查必須看「這次新寫出的檔」，不能看舊檔。
        """
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_SILENT)
        out_dir = tmp_path / "out"
        out_dir.mkdir()
        stale = out_dir / "good-bridge.png"
        stale.write_bytes(b"OLD-IMAGE-FROM-LAST-RUN")

        result = export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=out_dir, mmdc_cmd=fake
        )
        assert result["ok"] is False, f"舊檔騙過了 fail-closed 檢查：{result}"
        # 失敗時要保住上次的好圖（不清空、不覆蓋）
        assert stale.read_bytes() == b"OLD-IMAGE-FROM-LAST-RUN"

    def test_failed_render_preserves_previous_output(self, tmp_path: Path) -> None:
        """mmdc 渲染失敗（exit 1）→ 上次的好圖必須原封不動。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_FAIL)
        out_dir = tmp_path / "out"
        out_dir.mkdir()
        previous = out_dir / "good-bridge.png"
        previous.write_bytes(b"LAST-GOOD-IMAGE")

        result = export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=out_dir, mmdc_cmd=fake
        )
        assert result["ok"] is False
        assert previous.read_bytes() == b"LAST-GOOD-IMAGE"
        # 失敗不得殘留半成品暫存檔
        assert not list(out_dir.glob("*.tmp-*")), "失敗後輸出目錄殘留 .tmp-* 檔"

    def test_success_leaves_only_final_output(self, tmp_path: Path) -> None:
        """成功匯出 → 輸出目錄只留正式檔，不殘留 .tmp-* 暫存檔。"""
        fake = _make_fake_mmdc(tmp_path, _FAKE_MMDC_OK)
        out_dir = tmp_path / "out"
        result = export_diagram.export_one(
            GOOD_MMD, fmt="png", out_dir=out_dir, mmdc_cmd=fake
        )
        assert result["ok"] is True
        assert sorted(p.name for p in out_dir.iterdir()) == ["good-bridge.png"]


# ──────────────────────────────────────────────────────────────────────────────
# 3. CLI 的 exit 2 路徑（不需要 mmdc，永遠會跑）
# ──────────────────────────────────────────────────────────────────────────────


class TestCliExitTwo:
    """用法錯誤與環境不可用都是 exit 2。"""

    def test_nonexistent_path_exit_2(self, tmp_path: Path, capsys) -> None:
        """不存在的路徑 → exit 2，stderr 講人話。"""
        code = export_diagram._main([str(tmp_path / "ghost.mmd")])
        assert code == 2
        assert capsys.readouterr().err.strip()

    def test_no_args_exit_2(self) -> None:
        """沒給路徑 → exit 2（argparse 用法錯誤）。"""
        assert export_diagram._main([]) == 2

    def test_invalid_format_exit_2(self) -> None:
        """--format jpg 不在支援清單 → exit 2。"""
        assert export_diagram._main([str(GOOD_MMD), "--format", "jpg"]) == 2

    def test_invalid_scale_exit_2(self, capsys) -> None:
        """--scale 0 沒有意義 → exit 2。"""
        code = export_diagram._main([str(GOOD_MMD), "--scale", "0"])
        assert code == 2
        assert capsys.readouterr().err.strip()

    def test_missing_mmdc_exit_2(self, tmp_path: Path, monkeypatch, capsys) -> None:
        """環境找不到 mmdc → exit 2，錯誤訊息要教使用者怎麼裝。"""
        src = tmp_path / "x.mmd"
        src.write_text(GOOD_MMD.read_text(encoding="utf-8"), encoding="utf-8")

        def _boom() -> list[str]:
            raise RuntimeError("找不到 mmdc（mermaid-cli）。請在 repo 根目錄執行：npm install")

        monkeypatch.setattr(export_diagram, "_find_mmdc_cmd", _boom)
        code = export_diagram._main([str(src)])
        assert code == 2
        err = capsys.readouterr().err
        assert "npm install" in err, f"錯誤訊息應教人怎麼裝，實際：{err!r}"


# ──────────────────────────────────────────────────────────────────────────────
# 4. 真渲染（慢測試；沒 mmdc 就 skip）
# ──────────────────────────────────────────────────────────────────────────────

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


@needs_mmdc
@pytest.mark.slow
class TestRealRender:
    """用真 mmdc 渲染，驗證端到端的 CLI 行為與檔案內容。"""

    def test_single_file_png_export(self, tmp_path: Path, capsys) -> None:
        """單檔 png：exit 0、檔案非空、開頭是 PNG magic、stdout 一行 OK。"""
        code = export_diagram._main([str(GOOD_MMD), "--out", str(tmp_path)])
        assert code == 0, f"預期 exit 0，stdout/stderr：{capsys.readouterr()}"
        out_png = tmp_path / "good-bridge.png"
        assert out_png.exists(), "應產出 good-bridge.png"
        data = out_png.read_bytes()
        assert len(data) > 0, "PNG 檔不得為空"
        assert data.startswith(_PNG_MAGIC), "檔案開頭應為 PNG magic bytes"
        out_line = capsys.readouterr().out
        assert "OK →" in out_line and str(out_png) in out_line

    def test_single_file_svg_export(self, tmp_path: Path) -> None:
        """--format svg：產出 .svg，內容真的是 SVG。"""
        code = export_diagram._main(
            [str(GOOD_MMD), "--format", "svg", "--out", str(tmp_path)]
        )
        assert code == 0
        out_svg = tmp_path / "good-bridge.svg"
        assert out_svg.exists(), "應產出 good-bridge.svg"
        content = out_svg.read_text(encoding="utf-8")
        assert "<svg" in content, "檔案內容應包含 <svg"

    def test_default_out_is_source_dir(self, tmp_path: Path) -> None:
        """不給 --out → 輸出放在來源檔旁邊。"""
        src = tmp_path / "beside.mmd"
        src.write_text(GOOD_MMD.read_text(encoding="utf-8"), encoding="utf-8")
        code = export_diagram._main([str(src)])
        assert code == 0
        assert (tmp_path / "beside.png").exists(), "PNG 應與來源同目錄"

    def test_dossier_batch_export(self, tmp_path: Path, capsys) -> None:
        """給卷宗路徑 → diagrams/ 全部匯出，每檔一行 OK。"""
        diagrams = tmp_path / "diagrams"
        diagrams.mkdir()
        for name in ("one.mmd", "two.mmd"):
            (diagrams / name).write_text(
                GOOD_MMD.read_text(encoding="utf-8"), encoding="utf-8"
            )
        code = export_diagram._main([str(tmp_path)])
        assert code == 0
        assert (diagrams / "one.png").exists()
        assert (diagrams / "two.png").exists()
        ok_lines = [ln for ln in capsys.readouterr().out.splitlines() if "OK →" in ln]
        assert len(ok_lines) == 2, f"預期兩行 OK，實際：{ok_lines}"

    def test_bad_mmd_exit_1(self, tmp_path: Path, capsys) -> None:
        """語法壞掉的 .mmd → exit 1，stdout 有 ERROR 摘要。"""
        code = export_diagram._main([str(BAD_MMD), "--out", str(tmp_path)])
        assert code == 1
        assert "ERROR" in capsys.readouterr().out
