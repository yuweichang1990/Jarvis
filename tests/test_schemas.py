"""C-01 資料契約驗收測試（對應 docs/PLAN.md C-01 驗收情境）。"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from lib.schema import SchemaValidationError, validate

FIXTURES = Path(__file__).parent / "fixtures"


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


# ---------- session ----------

def test_valid_session_passes_and_returns_copy() -> None:
    obj = _load("session-valid.json")
    result = validate(obj, "session")
    assert result == obj
    assert result is not obj  # 回傳 deep copy，不共用參照（不可變原則）
    result["phase"] = "ops"
    assert obj["phase"] == "arch_design"


def test_bad_phase_enum_rejected() -> None:
    with pytest.raises(SchemaValidationError, match="phase"):
        validate(_load("session-bad-enum.json"), "session")


def test_maturity_out_of_range_rejected() -> None:
    obj = _load("session-valid.json")
    obj["axisMaturity"]["userFlow"] = 1.5
    with pytest.raises(SchemaValidationError, match="userFlow"):
        validate(obj, "session")


def test_missing_required_axis_rejected() -> None:
    obj = _load("session-valid.json")
    del obj["axisMaturity"]["businessValue"]
    with pytest.raises(SchemaValidationError):
        validate(obj, "session")


def test_value_card_requires_status() -> None:
    obj = _load("session-valid.json")
    del obj["cards"][0]["status"]  # 價值卡不標 assumption|validated → 拒絕（絕不腦補預設）
    with pytest.raises(SchemaValidationError, match="status"):
        validate(obj, "session")


def test_unknown_top_level_field_rejected() -> None:
    obj = _load("session-valid.json")
    obj["surprise"] = True
    with pytest.raises(SchemaValidationError):
        validate(obj, "session")


# ---------- catalog ----------

def _catalog_entry(**overrides: object) -> dict:
    entry: dict = {
        "id": "bridge",
        "name": "開場橋接圖",
        "half": "intent",
        "phase": "intent_open",
        "mermaidType": "flowchart",
        "fidelity": "approximate",
        "approxNote": "無原生橋接圖型別，以 4 欄 flowchart 近似",
        "seed": "none",
        "priority": "P0",
    }
    entry.update(overrides)
    return entry


def test_valid_catalog_entry_passes() -> None:
    validate([_catalog_entry()], "catalog")


def test_approximate_without_approx_note_rejected() -> None:
    entry = _catalog_entry()
    del entry["approxNote"]  # ADR-3：近似圖漏註記＝沒通過驗收
    with pytest.raises(SchemaValidationError, match="approxNote"):
        validate([entry], "catalog")


def test_native_entry_without_note_passes() -> None:
    entry = _catalog_entry(id="er", name="ER 圖", half="architecture", phase="arch_design",
                           mermaidType="erDiagram", fidelity="native", seed="medium", priority="P2")
    del entry["approxNote"]
    validate([entry], "catalog")


# ---------- stage-guide ----------

def _stage_guide() -> dict:
    return {
        "stageId": "intent_open",
        "version": "v1",
        "goal": "讓使用者說出想做什麼、為誰、解決什麼痛",
        "notGoals": ["別問技術/實作"],
        "referenceQuestions": ["用你自己的話跟我說，你想做什麼？"],
        "hardRails": ["每輪只問一個問題"],
        "fallback": "退回 referenceQuestions 第一條",
    }


def test_valid_stage_guide_passes() -> None:
    validate(_stage_guide(), "stage-guide")


def test_stage_guide_missing_fallback_rejected() -> None:
    guide = _stage_guide()
    del guide["fallback"]
    with pytest.raises(SchemaValidationError, match="fallback"):
        validate(guide, "stage-guide")


# ---------- 驗證器本身 ----------

def test_unknown_schema_name_fail_closed() -> None:
    with pytest.raises(SchemaValidationError, match="未知的 schema"):
        validate({}, "nonexistent")


# ---------- 2026-07-04 裁決 B（style 手勢隨反寫引擎於 T-31 退役，僅存 session 擴充）----------

def test_session_accepts_challenge_consent() -> None:
    obj = _load("session-valid.json")
    obj["challengeConsent"] = True
    validate(obj, "session")


# ---------- D7：turnSignals（逐輪感知訊號落盤，選填、向後相容） ----------


def _turn_signal(turn: int = 1) -> dict:
    """一筆合法的逐輪訊號（輪次序號＋phase＋三軸分數）。"""
    return {
        "turn": turn,
        "phase": "intent_open",
        "axisMaturity": {
            "problemAndAudience": 0.2,
            "userFlow": 0.1,
            "businessValue": 0.1,
        },
    }


def test_session_with_turn_signals_passes() -> None:
    """正例：session 帶 turnSignals（含選填 intentCategory）驗證通過。"""
    obj = _load("session-valid.json")
    obj["turnSignals"] = [
        _turn_signal(1),
        {**_turn_signal(2), "intentCategory": "who_or_pain"},
    ]
    validate(obj, "session")


def test_session_without_turn_signals_still_passes() -> None:
    """向後相容：舊 session 檔（沒有 turnSignals）照樣通過，必填集合不變。"""
    obj = _load("session-valid.json")
    assert "turnSignals" not in obj
    validate(obj, "session")


def test_turn_signal_turn_must_be_positive_integer() -> None:
    """反例：輪次序號從 1 起算，0 或負數 → 拒絕。"""
    obj = _load("session-valid.json")
    obj["turnSignals"] = [_turn_signal(0)]
    with pytest.raises(SchemaValidationError, match="turn"):
        validate(obj, "session")


def test_turn_signal_missing_axis_rejected() -> None:
    """反例：訊號裡三軸缺一軸 → 拒絕。"""
    obj = _load("session-valid.json")
    signal = _turn_signal()
    del signal["axisMaturity"]["businessValue"]
    obj["turnSignals"] = [signal]
    with pytest.raises(SchemaValidationError):
        validate(obj, "session")


def test_turn_signal_bad_phase_rejected() -> None:
    """反例：訊號的 phase 不在合法列舉 → 拒絕。"""
    obj = _load("session-valid.json")
    obj["turnSignals"] = [{**_turn_signal(), "phase": "nope"}]
    with pytest.raises(SchemaValidationError, match="phase"):
        validate(obj, "session")


def test_turn_signal_unknown_field_rejected() -> None:
    """反例：訊號內出現未知欄位 → 拒絕（additionalProperties: false）。"""
    obj = _load("session-valid.json")
    obj["turnSignals"] = [{**_turn_signal(), "surprise": True}]
    with pytest.raises(SchemaValidationError):
        validate(obj, "session")


# ---------- 錯誤訊息逐條列出（乾淨視角測試建議：一趟看完全部錯，不必修一條跑一次） ----------


def test_multiple_errors_all_listed_with_paths() -> None:
    """多條錯誤 → 訊息逐條列出，每條含 JSON 路徑，並註明總數。"""
    obj = _load("session-valid.json")
    obj["phase"] = "nope"                     # 錯 1
    obj["intentCategory"] = "nope"            # 錯 2
    obj["axisMaturity"]["userFlow"] = 1.5     # 錯 3
    with pytest.raises(SchemaValidationError) as exc_info:
        validate(obj, "session")
    msg = str(exc_info.value)
    assert "共 3 條錯誤" in msg
    # 每條錯都要列出來（含 JSON 路徑），不能只講第一條
    assert "$.phase" in msg
    assert "$.intentCategory" in msg
    assert "$.axisMaturity.userFlow" in msg


def test_first_error_path_stays_at_message_front() -> None:
    """第一條錯的路徑資訊保持在訊息最前（第一行），既有依欄位名找錯的用法不變。"""
    obj = _load("session-valid.json")
    obj["phase"] = "nope"
    obj["axisMaturity"]["userFlow"] = 1.5
    with pytest.raises(SchemaValidationError) as exc_info:
        validate(obj, "session")
    first_line = str(exc_info.value).splitlines()[0]
    assert first_line.startswith("session: $.")


def test_more_than_ten_errors_truncated_with_note() -> None:
    """錯誤超過 10 條 → 只列前 10 條，並註明還剩幾條沒列（訊息不洗版）。"""
    # 兩筆空 catalog 條目：每筆缺 8 個必填欄位 → 遠超 10 條錯誤
    with pytest.raises(SchemaValidationError) as exc_info:
        validate([{}, {}], "catalog")
    msg = str(exc_info.value)
    assert "  10. " in msg, "要列到第 10 條"
    assert "  11. " not in msg, "第 11 條起不再列出"
    assert "未列出" in msg, "超過上限要註明還有幾條沒列"
