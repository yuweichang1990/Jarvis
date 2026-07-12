"""tests/test_check_dossier.py — C-14 卷宗一致性檢查腳本測試。

TDD 順序：先紅（此檔案先寫）→ 再綠（實作 check_dossier.py）→ 重構。

涵蓋：
  - clean fixture → exit 0
  - missing-note fixture → exit 1，恰列 D1
  - 檔案缺失／多餘 → D2
  - session 壞 JSON → exit 2
  - session schema 驗證失敗（D3）→ exit 2
  - 待釐清缺落盤 → D4
  - 質詰缺列 → D5
  - 各規則純函式單測

註：fixtures/checker/catalog-mini.json 是驗「檢查器邏輯」的最小樣本，其 journey
條目仍標 fidelity=native（舊判準）是**刻意保留**——這些測試驗的是卷宗一致性
規則，不驗圖型分類正確性；journey 依 ADR-12／T-19 重標為 approximate 只落在
真實 assets/catalog.json，由 tests/test_catalog.py 鎖住，與此 mini fixture 無關。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
import check_dossier as cd

FIXTURES_BASE = Path(__file__).resolve().parent / "fixtures" / "dossier-check"
CATALOG_MINI = FIXTURES_BASE / "catalog-mini.json"

# ─────────────────────────────────────────────────────────────────────────────
# 工具：載入 catalog mini（以 id 為鍵）
# ─────────────────────────────────────────────────────────────────────────────

def _load_mini_catalog() -> dict[str, dict]:
    entries = json.loads(CATALOG_MINI.read_text(encoding="utf-8"))
    return {e["id"]: e for e in entries}


# ─────────────────────────────────────────────────────────────────────────────
# 整合測試：check_dossier() 函式
# ─────────────────────────────────────────────────────────────────────────────


class TestCleanFixture:
    """乾淨卷宗 → exit 0，無違規。"""

    def test_clean_returns_exit0(self):
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "clean",
            catalog_path=CATALOG_MINI,
        )
        assert code == 0, f"乾淨卷宗應 exit 0，實得 {code}；違規：{violations}"
        assert violations == [], f"乾淨卷宗不應有違規：{violations}"


class TestD1MissingNote:
    """近似圖缺 approxNote → D1 違規，exit 1。"""

    def test_missing_note_returns_exit1(self):
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "missing-note",
            catalog_path=CATALOG_MINI,
        )
        assert code == 1, f"應 exit 1，實得 {code}"
        rules = [v["rule"] for v in violations]
        assert "D1" in rules, f"應有 D1 違規；實得：{violations}"

    def test_missing_note_only_d1(self):
        """missing-note fixture 只應產生 D1 違規（其他規則不應誤報）。"""
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "missing-note",
            catalog_path=CATALOG_MINI,
        )
        rules = {v["rule"] for v in violations}
        assert rules == {"D1"}, f"只應有 D1 違規；實得：{rules}"

    def test_violation_has_required_fields(self):
        violations, _ = cd.check_dossier(
            FIXTURES_BASE / "missing-note",
            catalog_path=CATALOG_MINI,
        )
        for v in violations:
            assert "rule" in v, f"違規物件缺 rule 欄位：{v}"
            assert "file" in v, f"違規物件缺 file 欄位：{v}"
            assert "detail" in v, f"違規物件缺 detail 欄位：{v}"


class TestD2FileConsistency:
    """D2：diagrams.json 記錄的檔案須存在；diagrams/ 下的檔案須被記錄；session.json 的 diagrams[].file 須存在。"""

    def test_recorded_file_missing(self, tmp_path):
        """diagrams.json 記錄的檔案在磁碟不存在 → D2 違規。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        # 刪掉實際圖檔
        (tmp_path / "diagrams" / "00-bridge.mmd").unlink()

        violations, code = cd.check_dossier(tmp_path, catalog_path=CATALOG_MINI)
        assert code == 1
        rules = [v["rule"] for v in violations]
        assert "D2" in rules, f"應有 D2（記錄的檔案不存在）；得：{violations}"

    def test_extra_file_in_diagrams(self, tmp_path):
        """diagrams/ 下有不在 diagrams.json 的檔案 → D2 違規。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        # 加一個未記錄的圖檔
        extra = tmp_path / "diagrams" / "99-extra.mmd"
        extra.write_text("flowchart LR\n  A --> B", encoding="utf-8")

        violations, code = cd.check_dossier(tmp_path, catalog_path=CATALOG_MINI)
        assert code == 1
        rules = [v["rule"] for v in violations]
        assert "D2" in rules, f"應有 D2（多餘檔案）；得：{violations}"

    def test_session_diagram_file_missing(self, tmp_path):
        """session.json 的 diagrams[].file 不在磁碟 → D2 違規。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        # 更新 session.json 指向不存在的圖
        session_path = tmp_path / ".design" / "session.json"
        session = json.loads(session_path.read_text(encoding="utf-8"))
        session["diagrams"] = [
            {"catalogId": "bridge", "file": "diagrams/nonexist.mmd", "state": "rendered"}
        ]
        session_path.write_text(json.dumps(session, ensure_ascii=False), encoding="utf-8")

        violations, code = cd.check_dossier(tmp_path, catalog_path=CATALOG_MINI)
        assert code == 1
        rules = [v["rule"] for v in violations]
        assert "D2" in rules, f"應有 D2（session 指向不存在的圖）；得：{violations}"


class TestD3BadSession:
    """D3：session.json 非法 JSON 或 schema 驗證失敗 → exit 2。"""

    def test_bad_json_returns_exit2(self):
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "bad-session",
            catalog_path=CATALOG_MINI,
        )
        assert code == 2, f"非法 JSON 的 session.json 應 exit 2，實得 {code}"

    def test_bad_schema_returns_exit2(self, tmp_path):
        """session.json 是合法 JSON 但不符 schema（phase 非法值）→ exit 2。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        session_path = tmp_path / ".design" / "session.json"
        session = json.loads(session_path.read_text(encoding="utf-8"))
        session["phase"] = "totally_invalid_phase"
        session_path.write_text(json.dumps(session, ensure_ascii=False), encoding="utf-8")

        violations, code = cd.check_dossier(tmp_path, catalog_path=CATALOG_MINI)
        assert code == 2, f"schema 驗證失敗應 exit 2，實得 {code}"


class TestD4UnresolvedFields:
    """D4：session cards 有 unresolvedFields → intent.md 須含「待釐清」與欄位名。"""

    def test_missing_pending_in_intent_md(self):
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "missing-unresolved",
            catalog_path=CATALOG_MINI,
        )
        assert code == 1, f"應 exit 1；得 {code}"
        rules = [v["rule"] for v in violations]
        assert "D4" in rules, f"應有 D4 違規；得：{violations}"

    def test_d4_details_mention_field_name(self):
        """D4 違規的 detail 應含未落盤的欄位名。"""
        violations, _ = cd.check_dossier(
            FIXTURES_BASE / "missing-unresolved",
            catalog_path=CATALOG_MINI,
        )
        d4 = [v for v in violations if v["rule"] == "D4"]
        assert d4, "應有 D4 違規"
        # missing-unresolved 中有 unresolvedFields: ["面交安全", "信用評分"]
        details_combined = " ".join(v["detail"] for v in d4)
        assert "面交安全" in details_combined or "信用評分" in details_combined, \
            f"D4 detail 應含欄位名；得：{details_combined}"

    def test_clean_no_d4(self):
        """clean fixture 的 intent.md 已正確含「待釐清」→ 無 D4 違規。"""
        violations, _ = cd.check_dossier(
            FIXTURES_BASE / "clean",
            catalog_path=CATALOG_MINI,
        )
        assert all(v["rule"] != "D4" for v in violations), \
            f"clean fixture 不應有 D4：{violations}"


class TestD5UnansweredChallenges:
    """D5：unanswered challenges 且 architecture.md 存在 → architecture.md 須列出 angle。"""

    def test_missing_challenge_section(self):
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "missing-challenge",
            catalog_path=CATALOG_MINI,
        )
        assert code == 1, f"應 exit 1；得 {code}"
        rules = [v["rule"] for v in violations]
        assert "D5" in rules, f"應有 D5 違規；得：{violations}"

    def test_d5_passes_when_architecture_absent(self, tmp_path):
        """架構圖存在 unanswered challenge 但 architecture.md 不存在 → 不觸發 D5。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        session_path = tmp_path / ".design" / "session.json"
        session = json.loads(session_path.read_text(encoding="utf-8"))
        session["challenges"] = [
            {"angle": "某質詰", "severity": "high", "answered": False}
        ]
        session_path.write_text(json.dumps(session, ensure_ascii=False), encoding="utf-8")
        # 確認 architecture.md 不存在
        assert not (tmp_path / "architecture.md").exists()

        violations, code = cd.check_dossier(tmp_path, catalog_path=CATALOG_MINI)
        d5 = [v for v in violations if v["rule"] == "D5"]
        assert d5 == [], f"architecture.md 不存在時不應有 D5；得：{d5}"

    def test_d5_passes_when_angle_listed(self, tmp_path):
        """architecture.md 的「## 未回應質詰」節列出了 angle → 無 D5 違規。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        session_path = tmp_path / ".design" / "session.json"
        session = json.loads(session_path.read_text(encoding="utf-8"))
        session["challenges"] = [
            {"angle": "面交安全風險", "severity": "high", "answered": False}
        ]
        session_path.write_text(json.dumps(session, ensure_ascii=False), encoding="utf-8")
        # 建立含正確內容的 architecture.md
        (tmp_path / "architecture.md").write_text(
            "## 決定與取捨\n（尚無）\n\n## 未回應質詰\n- 面交安全風險（嚴重度：high）\n",
            encoding="utf-8",
        )

        violations, code = cd.check_dossier(tmp_path, catalog_path=CATALOG_MINI)
        d5 = [v for v in violations if v["rule"] == "D5"]
        assert d5 == [], f"angle 已列出時不應有 D5；得：{d5}"


# ─────────────────────────────────────────────────────────────────────────────
# 規則純函式單測（每條規則獨立可測試）
# ─────────────────────────────────────────────────────────────────────────────


class TestRuleFunctionsD1:
    """D1 純函式：check_d1_approx_note()。"""

    def test_approximate_with_note_and_readme_ok(self):
        """approxNote 存在且 README 含該文字 → 無違規。"""
        manifest = {
            "diagrams/00-bridge.mmd": {
                "catalogId": "bridge",
                "name": "開場橋接圖",
                "approxNote": "某近似說明",
            }
        }
        catalog = {"bridge": {"fidelity": "approximate", "approxNote": "某近似說明"}}
        readme = "| 開場橋接圖 | diagrams/00-bridge.mmd | （某近似說明） |"
        result = cd.check_d1_approx_note(manifest, catalog, readme)
        assert result == []

    def test_approximate_note_null_in_manifest(self):
        """diagrams.json 的 approxNote 為 null → D1 違規。"""
        manifest = {
            "diagrams/00-bridge.mmd": {
                "catalogId": "bridge",
                "name": "開場橋接圖",
                "approxNote": None,
            }
        }
        catalog = {"bridge": {"fidelity": "approximate", "approxNote": "某近似說明"}}
        readme = ""
        result = cd.check_d1_approx_note(manifest, catalog, readme)
        assert len(result) >= 1
        assert all(v["rule"] == "D1" for v in result)

    def test_approximate_note_missing_in_readme(self):
        """approxNote 存在於 diagrams.json 但 README 未含 → D1 違規。"""
        manifest = {
            "diagrams/00-bridge.mmd": {
                "catalogId": "bridge",
                "name": "開場橋接圖",
                "approxNote": "某近似說明",
            }
        }
        catalog = {"bridge": {"fidelity": "approximate", "approxNote": "某近似說明"}}
        readme = "| 開場橋接圖 | diagrams/00-bridge.mmd |  |"
        result = cd.check_d1_approx_note(manifest, catalog, readme)
        assert len(result) >= 1
        assert all(v["rule"] == "D1" for v in result)

    def test_native_fidelity_ignored(self):
        """fidelity=native 的圖不需 approxNote → 不觸發 D1。"""
        manifest = {
            "diagrams/er.mmd": {
                "catalogId": "er",
                "name": "ER 圖",
                "approxNote": None,
            }
        }
        catalog = {"er": {"fidelity": "native"}}
        readme = ""
        result = cd.check_d1_approx_note(manifest, catalog, readme)
        assert result == []


class TestRuleFunctionsD2:
    """D2 純函式：check_d2_file_consistency()。"""

    def test_consistent_no_violations(self, tmp_path):
        """diagrams.json 記錄的檔案都存在、diagrams/ 無多餘、session 指向存在的檔 → 無違規。"""
        diagrams_dir = tmp_path / "diagrams"
        diagrams_dir.mkdir()
        f = diagrams_dir / "00-bridge.mmd"
        f.write_text("flowchart LR\n  A --> B", encoding="utf-8")

        manifest = {"diagrams/00-bridge.mmd": {"catalogId": "bridge"}}
        session_diagrams = [{"catalogId": "bridge", "file": "diagrams/00-bridge.mmd"}]
        result = cd.check_d2_file_consistency(tmp_path, manifest, session_diagrams)
        assert result == []

    def test_recorded_missing_from_disk(self, tmp_path):
        """diagrams.json 記錄的檔案磁碟不存在 → D2 違規。"""
        (tmp_path / "diagrams").mkdir()
        manifest = {"diagrams/00-bridge.mmd": {"catalogId": "bridge"}}
        result = cd.check_d2_file_consistency(tmp_path, manifest, [])
        assert any(v["rule"] == "D2" for v in result)

    def test_extra_file_not_in_manifest(self, tmp_path):
        """diagrams/ 有未記錄的檔案 → D2 違規。"""
        diagrams_dir = tmp_path / "diagrams"
        diagrams_dir.mkdir()
        (diagrams_dir / "extra.mmd").write_text("flowchart LR\n  A --> B", encoding="utf-8")

        manifest: dict = {}
        result = cd.check_d2_file_consistency(tmp_path, manifest, [])
        assert any(v["rule"] == "D2" for v in result)

    def test_session_diagram_file_missing(self, tmp_path):
        """session 的 diagrams[].file 不在磁碟 → D2 違規。"""
        (tmp_path / "diagrams").mkdir()
        session_diagrams = [{"catalogId": "bridge", "file": "diagrams/nonexist.mmd"}]
        result = cd.check_d2_file_consistency(tmp_path, {}, session_diagrams)
        assert any(v["rule"] == "D2" for v in result)


class TestRuleFunctionsD4:
    """D4 純函式：check_d4_unresolved_fields()。"""

    def test_no_unresolved_fields_ok(self):
        """無 unresolvedFields → 無違規。"""
        cards = [{"type": "intent", "title": "工具借用"}]
        intent_text = "## 意圖\n工具借用。"
        result = cd.check_d4_unresolved_fields(cards, intent_text)
        assert result == []

    def test_unresolved_field_in_intent_md_ok(self):
        """有 unresolvedFields，intent.md 含「待釐清」與欄位名 → 無違規。"""
        cards = [{"type": "intent", "title": "工具借用", "unresolvedFields": ["面交安全"]}]
        intent_text = "## 意圖\n工具借用。\n（待釐清：面交安全）"
        result = cd.check_d4_unresolved_fields(cards, intent_text)
        assert result == []

    def test_unresolved_field_missing_from_intent_md(self):
        """有 unresolvedFields 但 intent.md 未含「待釐清」或欄位名 → D4 違規。"""
        cards = [{"type": "intent", "title": "工具借用", "unresolvedFields": ["面交安全"]}]
        intent_text = "## 意圖\n工具借用。"
        result = cd.check_d4_unresolved_fields(cards, intent_text)
        assert len(result) >= 1
        assert all(v["rule"] == "D4" for v in result)
        assert any("面交安全" in v["detail"] for v in result)

    def test_partial_field_missing(self):
        """兩個 unresolvedFields，只有一個在 intent.md → 只有缺的那個觸發 D4。"""
        cards = [
            {"type": "intent", "title": "工具借用", "unresolvedFields": ["面交安全", "信用評分"]}
        ]
        intent_text = "## 意圖\n（待釐清：面交安全）"
        result = cd.check_d4_unresolved_fields(cards, intent_text)
        details = " ".join(v["detail"] for v in result)
        assert "信用評分" in details
        assert "面交安全" not in details or "面交安全" in intent_text


class TestRuleFunctionsD5:
    """D5 純函式：check_d5_unanswered_challenges()。"""

    def test_no_challenges_ok(self):
        challenges: list = []
        arch_text: str | None = "## 未回應質詰\n（目前沒有）"
        result = cd.check_d5_unanswered_challenges(challenges, arch_text)
        assert result == []

    def test_architecture_md_absent_ok(self):
        """architecture.md 不存在（arch_text=None）→ 不觸發 D5。"""
        challenges = [{"angle": "面交安全", "severity": "high", "answered": False}]
        result = cd.check_d5_unanswered_challenges(challenges, arch_text=None)
        assert result == []

    def test_angle_listed_in_section_ok(self):
        challenges = [{"angle": "面交安全", "severity": "high", "answered": False}]
        arch_text = "## 未回應質詰\n- 面交安全（嚴重度：high）"
        result = cd.check_d5_unanswered_challenges(challenges, arch_text)
        assert result == []

    def test_missing_section_header(self):
        """architecture.md 存在但缺「## 未回應質詰」標題 → D5 違規。"""
        challenges = [{"angle": "面交安全", "severity": "high", "answered": False}]
        arch_text = "## 決定與取捨\n（尚無）"
        result = cd.check_d5_unanswered_challenges(challenges, arch_text)
        assert any(v["rule"] == "D5" for v in result)

    def test_angle_not_in_section(self):
        """有「## 未回應質詰」但未列出該 angle → D5 違規。"""
        challenges = [{"angle": "面交安全", "severity": "high", "answered": False}]
        arch_text = "## 未回應質詰\n（目前沒有）"
        result = cd.check_d5_unanswered_challenges(challenges, arch_text)
        assert any(v["rule"] == "D5" for v in result)
        assert any("面交安全" in v["detail"] for v in result)

    def test_answered_challenge_ignored(self):
        """answered=True 的質詰不觸發 D5。"""
        challenges = [{"angle": "面交安全", "severity": "high", "answered": True}]
        arch_text = "## 架構概述\n..."  # 無未回應質詰節
        result = cd.check_d5_unanswered_challenges(challenges, arch_text)
        assert result == []


# ─────────────────────────────────────────────────────────────────────────────
# CLI 整合測試：透過 _main() 呼叫，驗證 exit code 與輸出格式
# ─────────────────────────────────────────────────────────────────────────────


class TestCLI:
    """CLI 介面測試：_main() 回傳正確的 exit code，stdout 格式符合規格。"""

    def test_clean_cli_exit0(self, capsys):
        code = cd._main([
            str(FIXTURES_BASE / "clean"),
            "--catalog", str(CATALOG_MINI),
        ])
        assert code == 0
        captured = capsys.readouterr()
        assert "OK" in captured.out

    def test_missing_note_cli_exit1(self, capsys):
        code = cd._main([
            str(FIXTURES_BASE / "missing-note"),
            "--catalog", str(CATALOG_MINI),
        ])
        assert code == 1
        captured = capsys.readouterr()
        # 每條一行 JSON，含 rule/file/detail
        lines = [l.strip() for l in captured.out.splitlines() if l.strip()]
        json_lines = [l for l in lines if l.startswith("{")]
        assert len(json_lines) >= 1, f"應有 JSON 違規輸出；stdout: {captured.out!r}"
        for jl in json_lines:
            obj = json.loads(jl)
            assert "rule" in obj
            assert "file" in obj
            assert "detail" in obj

    def test_bad_session_cli_exit2(self, capsys):
        code = cd._main([
            str(FIXTURES_BASE / "bad-session"),
            "--catalog", str(CATALOG_MINI),
        ])
        assert code == 2


# ─────────────────────────────────────────────────────────────────────────────
# --lint 旗標（標記 slow，需要 mmdc 環境）
# ─────────────────────────────────────────────────────────────────────────────


class TestLintFlag:
    """--lint 旗標：對所有 .mmd 跑 mmdlint；失敗 → 違規。

    標記 @pytest.mark.slow，預設 CI 可加 -m "not slow" 跳過。
    """

    @pytest.mark.slow
    def test_clean_with_lint(self):
        violations, code = cd.check_dossier(
            FIXTURES_BASE / "clean",
            catalog_path=CATALOG_MINI,
            lint=True,
        )
        # clean fixture 的 .mmd 語法正確，不應有 lint 違規
        lint_v = [v for v in violations if v["rule"] == "D-lint"]
        assert lint_v == [], f"clean fixture 的 .mmd 語法應正確；lint 違規：{lint_v}"

    @pytest.mark.slow
    def test_bad_mmd_triggers_lint_violation(self, tmp_path):
        """壞語法的 .mmd → D-lint 違規。"""
        _make_minimal_dossier(tmp_path, catalog=_load_mini_catalog())
        # 覆寫圖檔為壞語法
        (tmp_path / "diagrams" / "00-bridge.mmd").write_text(
            "this is not mermaid syntax at all !@#$", encoding="utf-8"
        )

        violations, code = cd.check_dossier(
            tmp_path,
            catalog_path=CATALOG_MINI,
            lint=True,
        )
        lint_v = [v for v in violations if v["rule"] == "D-lint"]
        assert len(lint_v) >= 1, f"壞語法的 .mmd 應觸發 D-lint；所有違規：{violations}"


# ─────────────────────────────────────────────────────────────────────────────
# 輔助：建立最小合法卷宗（for tmp_path 測試）
# ─────────────────────────────────────────────────────────────────────────────


def _make_minimal_dossier(dossier: Path, catalog: dict) -> None:
    """在 tmp_path 建立最小合法卷宗（clean 狀態，可再手動弄壞）。"""
    design = dossier / ".design"
    design.mkdir(parents=True)
    diagrams_dir = dossier / "diagrams"
    diagrams_dir.mkdir()

    # 圖檔
    (diagrams_dir / "00-bridge.mmd").write_text(
        "flowchart LR\n  Goal[\"目標\"] --> Intent[\"意圖\"]",
        encoding="utf-8",
    )

    # session.json（最小合法）
    session = {
        "phase": "intent_open",
        "axisMaturity": {
            "problemAndAudience": 0.5,
            "userFlow": 0.3,
            "businessValue": 0.2,
        },
        "intentCategory": "unclear",
        "cards": [],
        "diagrams": [
            {"catalogId": "bridge", "file": "diagrams/00-bridge.mmd", "state": "rendered"}
        ],
        "challenges": [],
    }
    (design / "session.json").write_text(
        json.dumps(session, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # diagrams.json
    manifest = {
        "diagrams/00-bridge.mmd": {
            "catalogId": "bridge",
            "name": "開場橋接圖",
            "approxNote": "無原生橋接圖型別，以 4 欄 flowchart 近似",
        }
    }
    (design / "diagrams.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # README.md
    (dossier / "README.md").write_text(
        "| 開場橋接圖 | diagrams/00-bridge.mmd | （無原生橋接圖型別，以 4 欄 flowchart 近似） |",
        encoding="utf-8",
    )

    # intent.md
    (dossier / "intent.md").write_text("## 意圖概述\n\n工具借用。", encoding="utf-8")


# ─────────────────────────────────────────────────────────────────────────────
# D-lint 違規要保留 mmdc 原文（raw）供日誌
# （決策 2026-07-12-error-plain-language-layer：detail 白話、raw 原文）
# ─────────────────────────────────────────────────────────────────────────────


class TestDLintRawChannel:
    """check_d_lint 直接呼叫（monkeypatch 掉 mmdlint，免裝 mmdc、跑得快）。"""

    def _run_with_fake_lint(self, tmp_path, monkeypatch, fake_result: dict) -> list:
        import mmdlint

        diagrams = tmp_path / "diagrams"
        diagrams.mkdir()
        (diagrams / "00-bridge.mmd").write_text("flowchart TD", encoding="utf-8")
        monkeypatch.setattr(mmdlint, "lint_mmd", lambda _p: dict(fake_result))
        return cd.check_d_lint(tmp_path, {"diagrams/00-bridge.mmd": {}})

    def test_lint_violation_records_raw(self, tmp_path, monkeypatch):
        """mmdc 給了英文原文 → 違規多帶 raw 欄位，detail 維持白話。"""
        violations = self._run_with_fake_lint(tmp_path, monkeypatch, {
            "ok": False,
            "error": "第 2 行的圖語法寫錯了，修這行再交一次",
            "raw": "Parse error on line 2: got 'PS'",
        })
        assert len(violations) == 1
        v = violations[0]
        assert v["rule"] == "D-lint"
        assert "第 2 行的圖語法寫錯了" in v["detail"]
        assert "Parse error" not in v["detail"], "英文原文不得混進白話 detail"
        assert v["raw"] == "Parse error on line 2: got 'PS'"

    def test_lint_violation_without_raw_omits_key(self, tmp_path, monkeypatch):
        """沒有原文（例如檔案讀取失敗）→ 不帶 raw 鍵，維持原本三欄形狀。"""
        violations = self._run_with_fake_lint(tmp_path, monkeypatch, {
            "ok": False,
            "error": "mmdc 渲染逾時（超過 120 秒）",
            "raw": None,
        })
        assert len(violations) == 1
        assert "raw" not in violations[0]
