"""錯誤白話翻譯層測試（決策 2026-07-12-error-plain-language-layer）。

涵蓋兩層：
  1. lib/error_copy.py 純函式本身——決定性（同輸入同輸出）、各分類鍵句型、
     欄位路徑絕不遺失、未知類別 fail-closed 回通用保底句。
  2. 各腳本出口的接線——mmdlint 的白話＋原文兩行制（用假 mmdc 注入，不需要
     真渲染環境）、lib/schema.py CLI 的兩行制 stderr。
     （router CLI 的兩行制斷言放在 test_router.py 既有的 CLI 測試裡。）
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from lib.error_copy import (
    GENERIC_FALLBACK,
    RAW_PREFIX,
    envelope,
    extract_field_paths,
    flatten_raw,
    plain_schema_sentence,
    split_envelope,
    translate_json_decode_error,
    translate_mmdc_error,
    translate_validation_error,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_CLI = REPO_ROOT / "src" / "jarvis" / "scripts" / "lib" / "schema.py"


def _first_error(schema: dict, instance: object) -> object:
    """跑真的 jsonschema 驗證器，取排序後的第一條錯誤（與 lib.schema 同排序）。"""
    errors = sorted(
        Draft202012Validator(schema).iter_errors(instance),
        key=lambda e: (len(list(e.absolute_path)), str(list(e.absolute_path))),
    )
    assert errors, "測試前提：這組 schema/instance 應該驗不過"
    return errors[0]


# ─────────────────────────────────────────────────────────────────────────────
# 1. translate_validation_error：各分類鍵句型，欄位路徑必在
# ─────────────────────────────────────────────────────────────────────────────


class TestTranslateValidationError:
    def test_required_names_missing_field_and_parent_path(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "axisMaturity": {
                    "type": "object",
                    "required": ["userFlow"],
                }
            },
        }
        err = _first_error(schema, {"axisMaturity": {}})
        sentence = translate_validation_error(err)
        assert "$.axisMaturity" in sentence
        assert "userFlow" in sentence
        assert "必填" in sentence

    def test_required_at_root_uses_dollar_path(self) -> None:
        schema = {"type": "object", "required": ["phase"]}
        sentence = translate_validation_error(_first_error(schema, {}))
        assert sentence.startswith("$ ")
        assert "phase" in sentence

    def test_enum_lists_allowed_values(self) -> None:
        schema = {
            "type": "object",
            "properties": {"phase": {"enum": ["intent_open", "ops"]}},
        }
        sentence = translate_validation_error(_first_error(schema, {"phase": "banana"}))
        assert "$.phase" in sentence
        assert "intent_open" in sentence and "ops" in sentence
        assert "banana" not in sentence  # 不回印使用者給的壞值，只講怎麼填

    def test_type_translates_expected_type(self) -> None:
        schema = {"type": "object", "properties": {"phase": {"type": "string"}}}
        sentence = translate_validation_error(_first_error(schema, {"phase": 123}))
        assert "$.phase" in sentence
        assert "文字" in sentence

    def test_maximum_and_minimum(self) -> None:
        schema = {
            "type": "object",
            "properties": {"score": {"type": "number", "maximum": 1, "minimum": 0}},
        }
        over = translate_validation_error(_first_error(schema, {"score": 1.5}))
        assert "$.score" in over and "太大" in over and "1" in over
        under = translate_validation_error(_first_error(schema, {"score": -2}))
        assert "$.score" in under and "太小" in under and "0" in under

    def test_additional_properties_names_extras(self) -> None:
        schema = {
            "type": "object",
            "properties": {"phase": {}},
            "additionalProperties": False,
        }
        sentence = translate_validation_error(
            _first_error(schema, {"phase": "x", "hacker": 1})
        )
        assert "hacker" in sentence
        assert "不認得" in sentence

    def test_min_length_one_reads_as_empty_string(self) -> None:
        schema = {"type": "object", "properties": {"name": {"type": "string", "minLength": 1}}}
        sentence = translate_validation_error(_first_error(schema, {"name": ""}))
        assert "$.name" in sentence
        assert "空字串" in sentence

    def test_unknown_validator_fails_closed_but_keeps_path(self) -> None:
        from jsonschema.exceptions import ValidationError

        err = ValidationError("weird", validator="format", path=["foo"])
        sentence = translate_validation_error(err)
        assert "$.foo" in sentence
        assert "沒通過資料檢查" in sentence

    def test_deterministic_same_input_same_output(self) -> None:
        schema = {"type": "object", "required": ["phase", "intentCategory"]}
        results = {translate_validation_error(_first_error(schema, {})) for _ in range(5)}
        assert len(results) == 1


# ─────────────────────────────────────────────────────────────────────────────
# 2. 信封與路徑抽取
# ─────────────────────────────────────────────────────────────────────────────


class TestEnvelopeAndPaths:
    def test_envelope_is_exactly_two_lines_even_with_multiline_raw(self) -> None:
        text = envelope("白話句", "line one\n  line two\n\nline three")
        lines = text.splitlines()
        assert len(lines) == 2
        assert lines[0] == "白話句"
        assert lines[1] == f"{RAW_PREFIX}line one line two line three"

    def test_flatten_raw_strips_and_joins(self) -> None:
        assert flatten_raw("a\n  b\n") == "a b"

    def test_split_envelope_roundtrip(self) -> None:
        """envelope 組出來的兩行制訊息，split_envelope 拆得回（白話, 原文）。"""
        plain, raw = split_envelope(envelope("讀不到檔案 x。", "[Errno 2] No such file"))
        assert plain == "讀不到檔案 x。"
        assert raw == "[Errno 2] No such file"

    def test_split_envelope_plain_only_message_untouched(self) -> None:
        """純白話訊息（沒有「原文：」行）原樣回傳、原文為 None——不損傷既有白話錯誤。"""
        assert split_envelope("規則 3 引用了不存在的圖 id。") == (
            "規則 3 引用了不存在的圖 id。",
            None,
        )

    def test_split_envelope_first_line_raw_prefix_is_plain(self) -> None:
        """「原文：」出現在第一行時視為白話內容本身，不誤拆。"""
        assert split_envelope(f"{RAW_PREFIX}其實是白話") == (f"{RAW_PREFIX}其實是白話", None)

    def test_extract_field_paths_from_schema_error_text(self) -> None:
        raw = (
            "session: $.axisMaturity: 'userFlow' is a required property（共 2 條錯誤）\n"
            "全部錯誤如下：\n"
            "  1. $.axisMaturity: 'userFlow' is a required property\n"
            "  2. $.diagrams[0].file: 123 is not of type 'string'"
        )
        assert extract_field_paths(raw) == ("$.axisMaturity", "$.diagrams[0].file")

    def test_extract_field_paths_root_and_dedupe(self) -> None:
        assert extract_field_paths("s: $: bad\n  1. $: bad") == ("$",)

    def test_plain_schema_sentence_keeps_paths(self) -> None:
        raw = "session: $.phase: 'banana' is not one of [...]（共 1 條錯誤）"
        sentence = plain_schema_sentence(raw)
        assert "$.phase" in sentence
        assert "資料檢查沒過" in sentence

    def test_plain_schema_sentence_subject_spacing(self) -> None:
        raw = "session: $.phase: bad（共 1 條錯誤）"
        assert plain_schema_sentence(raw, subject="session.json").startswith(
            "session.json 的"
        )
        assert plain_schema_sentence(raw, subject="這步").startswith("這步的")

    def test_plain_schema_sentence_without_paths_fails_closed(self) -> None:
        assert plain_schema_sentence("totally unexpected english") == GENERIC_FALLBACK


# ─────────────────────────────────────────────────────────────────────────────
# 3. mmdc 錯誤翻譯（拍板文案）
# ─────────────────────────────────────────────────────────────────────────────


class TestTranslateMmdcError:
    def test_parse_error_maps_line_number(self) -> None:
        raw = "Parse error on line 7:\n...graph TD;;"
        assert translate_mmdc_error(raw) == "第 7 行的圖語法寫錯了，修這行再交一次"

    def test_unknown_diagram_declaration(self) -> None:
        raw = "UnknownDiagramError: No diagram type detected matching given configuration"
        assert translate_mmdc_error(raw) == "這種圖的開頭宣告不認得"

    def test_timeout_and_puppeteer_map_to_renderer_no_response(self) -> None:
        assert translate_mmdc_error("TimeoutError: Timed out after 30000 ms") == "圖渲染器沒回應"
        assert translate_mmdc_error("Error: Could not find Chromium (puppeteer)") == "圖渲染器沒回應"

    def test_unknown_pattern_fails_closed_to_generic(self) -> None:
        assert translate_mmdc_error("some gibberish nobody expects") == GENERIC_FALLBACK

    def test_deterministic(self) -> None:
        raw = "Parse error on line 12:"
        assert {translate_mmdc_error(raw) for _ in range(5)} == {
            "第 12 行的圖語法寫錯了，修這行再交一次"
        }


# ─────────────────────────────────────────────────────────────────────────────
# 4. JSON 解析錯誤翻譯（鎖類別屬性 lineno/colno）
# ─────────────────────────────────────────────────────────────────────────────


def test_translate_json_decode_error_points_at_location() -> None:
    with pytest.raises(json.JSONDecodeError) as exc_info:
        json.loads('{\n  "a": ,\n}')
    phrase = translate_json_decode_error(exc_info.value)
    assert "第 2 行" in phrase
    assert "JSON" in phrase


# ─────────────────────────────────────────────────────────────────────────────
# 5. 接線：mmdlint 的兩行制（假 mmdc 注入，不需要真渲染環境）
# ─────────────────────────────────────────────────────────────────────────────


def _fake_mmdc(tmp_path: Path, stderr_text: str) -> list[str]:
    """做一支永遠失敗、往 stderr 印指定內容的假 mmdc（跨平台：用 python 跑）。"""
    script = tmp_path / "fake_mmdc.py"
    script.write_text(
        "import sys\n"
        f"sys.stderr.write({stderr_text!r})\n"
        "sys.exit(1)\n",
        encoding="utf-8",
    )
    return [sys.executable, str(script)]


class TestMmdlintWiring:
    def test_lint_mmd_translates_parse_error_and_keeps_raw(self, tmp_path: Path) -> None:
        import mmdlint

        mmd = tmp_path / "bad.mmd"
        mmd.write_text("graph TD;;\n", encoding="utf-8")
        result = mmdlint.lint_mmd(
            mmd, mmdc_cmd=_fake_mmdc(tmp_path, "Parse error on line 1:\nboom")
        )
        assert result["ok"] is False
        assert result["error"] == "第 1 行的圖語法寫錯了，修這行再交一次"
        assert "Parse error on line 1" in result["raw"]

    def test_lint_mmd_unknown_error_falls_back_generic(self, tmp_path: Path) -> None:
        import mmdlint

        mmd = tmp_path / "bad.mmd"
        mmd.write_text("graph TD;;\n", encoding="utf-8")
        result = mmdlint.lint_mmd(
            mmd, mmdc_cmd=_fake_mmdc(tmp_path, "totally new failure wording")
        )
        assert result["ok"] is False
        assert result["error"] == GENERIC_FALLBACK
        assert result["raw"] == "totally new failure wording"

    def test_cli_prints_error_prefix_shape_plus_raw_line(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
    ) -> None:
        """CLI 保持「<path>: ERROR <白話>」的行形，之後補一行「原文：…」；exit 1。"""
        import mmdlint

        mmd = tmp_path / "bad.mmd"
        mmd.write_text("graph TD;;\n", encoding="utf-8")
        monkeypatch.setattr(mmdlint, "_find_mmdc_cmd", lambda: ["fake"])
        monkeypatch.setattr(
            mmdlint,
            "lint_mmd",
            lambda p, mmdc_cmd=None: {
                "ok": False,
                "error": "第 1 行的圖語法寫錯了，修這行再交一次",
                "raw": "Parse error on line 1: boom",
            },
        )
        rc = mmdlint._main([str(mmd)])
        out = capsys.readouterr().out
        assert rc == 1
        assert f"{mmd}: ERROR 第 1 行的圖語法寫錯了，修這行再交一次" in out
        assert f"{RAW_PREFIX}Parse error on line 1: boom" in out


# ─────────────────────────────────────────────────────────────────────────────
# 6. 接線：lib/schema.py CLI 的兩行制（validate() 本體訊息不變，只翻 CLI 出口）
# ─────────────────────────────────────────────────────────────────────────────


class TestSchemaCliWiring:
    def _run(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(SCHEMA_CLI), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )

    def test_invalid_session_prints_plain_line_plus_raw_line_exit_2(
        self, tmp_path: Path
    ) -> None:
        bad = tmp_path / "bad-session.json"
        bad.write_text(
            json.dumps(
                {
                    "phase": "intent_clarify",
                    "intentCategory": "user_flow",
                    "axisMaturity": {"problemAndAudience": 0.5},
                }
            ),
            encoding="utf-8",
        )
        proc = self._run("--check", str(bad), "--schema", "session")
        assert proc.returncode == 2
        lines = [ln for ln in proc.stderr.splitlines() if ln.strip()]
        assert len(lines) == 2, f"stderr 應為兩行制信封：{proc.stderr!r}"
        # 第一行白話：含欄位路徑、不含英文原文
        assert "$.axisMaturity" in lines[0]
        assert "required" not in lines[0]
        # 第二行原文：保留 SchemaValidationError 與英文細節供除錯
        assert lines[1].startswith(RAW_PREFIX)
        assert "SchemaValidationError" in lines[1]

    def test_valid_file_still_exits_0(self, tmp_path: Path) -> None:
        good = tmp_path / "ok-session.json"
        good.write_text(
            json.dumps(
                {
                    "phase": "intent_clarify",
                    "intentCategory": "user_flow",
                    "axisMaturity": {
                        "problemAndAudience": 0.5,
                        "userFlow": 0.5,
                        "businessValue": 0.5,
                    },
                }
            ),
            encoding="utf-8",
        )
        proc = self._run("--check", str(good), "--schema", "session")
        assert proc.returncode == 0, proc.stderr
        assert "OK" in proc.stdout

    def test_broken_json_gets_plain_line_plus_raw_line_exit_2(self, tmp_path: Path) -> None:
        broken = tmp_path / "broken.json"
        broken.write_text('{"a": ,}', encoding="utf-8")
        proc = self._run("--check", str(broken), "--schema", "session")
        assert proc.returncode == 2
        assert "JSON" in proc.stderr
        assert RAW_PREFIX in proc.stderr

    def test_schema_file_load_failure_gets_two_line_envelope(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
    ) -> None:
        """schema 定義檔本身讀不到 → 白話第一行（含檔名、無英文原文）＋原文行。"""
        import lib.schema as schema_mod

        good = tmp_path / "any.json"
        good.write_text("{}", encoding="utf-8")
        # 把 schema 目錄指到不存在的地方，並清空快取，逼出載入失敗分支
        monkeypatch.setattr(schema_mod, "_SCHEMA_DIR", tmp_path / "no-such-dir")
        monkeypatch.setattr(schema_mod, "_cache", {})

        rc = schema_mod._main(["--check", str(good), "--schema", "session"])
        assert rc == 2
        err = capsys.readouterr().err
        lines = [ln for ln in err.splitlines() if ln.strip()]
        assert len(lines) == 2, f"stderr 應為兩行制信封，實際：{err!r}"
        # 第一行白話：指名 schema 檔，不得混入英文例外原文
        assert "session.schema.json" in lines[0]
        assert "Errno" not in lines[0]
        assert "No such file" not in lines[0]
        # 第二行原文：保留英文細節供除錯
        assert lines[1].startswith(RAW_PREFIX)
        assert "SchemaValidationError" in lines[1]
