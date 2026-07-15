"""D7 逐輪感知訊號落盤測試。

在講什麼：技能形態過去只把「最新的」三軸分數與 phase 存進 session.json，
golden set 重放因此只能比最終落點。D7 讓每次帶著訊號落盤都在 session 的
turnSignals 追加一筆快照（輪次序號、phase、三軸分數），逐輪基準從此累積。

測兩層：
1. 純函式 lib/turn_signals.py（merge_turn_signals）——不可變（回傳新物件、
   不改動輸入）、追加序號正確、呼叫端自帶 turnSignals 時尊重原樣。
2. 卷宗寫入器 dossier.write_dossier 的接線——第一次寫建立軌跡、第二次寫
   保留舊筆再追加、舊檔壞掉從頭累積、併完驗證不過整筆拒絕（fail-closed）。
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from lib.schema import SchemaValidationError
from lib.turn_signals import merge_turn_signals
from dossier import write_dossier


def _session(
    phase: str = "intent_open",
    pa: float = 0.2,
    uf: float = 0.1,
    bv: float = 0.1,
    intent: str = "who_or_pain",
) -> dict:
    """一份最小合法 session（沒有 turnSignals，模擬感知層每輪吐出的訊號）。"""
    return {
        "phase": phase,
        "intentCategory": intent,
        "axisMaturity": {
            "problemAndAudience": pa,
            "userFlow": uf,
            "businessValue": bv,
        },
    }


def _read_session(dossier_dir: Path) -> dict:
    return json.loads(
        (dossier_dir / ".design" / "session.json").read_text(encoding="utf-8")
    )


# ---------------------------------------------------------------------------
# 1. 純函式：merge_turn_signals
# ---------------------------------------------------------------------------


class TestMergeTurnSignals:
    def test_first_turn_starts_at_one(self) -> None:
        """沒有舊 session → 軌跡從 turn=1 起算，快照含 phase／三軸／intentCategory。"""
        incoming = _session()
        merged = merge_turn_signals(incoming, None)
        assert merged["turnSignals"] == [
            {
                "turn": 1,
                "phase": "intent_open",
                "axisMaturity": incoming["axisMaturity"],
                "intentCategory": "who_or_pain",
            }
        ]

    def test_appends_after_existing_history(self) -> None:
        """舊 session 已有兩筆 → 新的一筆序號是 3，舊筆原樣保留。"""
        previous = _session()
        previous["turnSignals"] = [
            {"turn": 1, "phase": "intent_open", "axisMaturity": previous["axisMaturity"]},
            {"turn": 2, "phase": "intent_open", "axisMaturity": previous["axisMaturity"]},
        ]
        incoming = _session(phase="intent_clarify", pa=0.5)
        merged = merge_turn_signals(incoming, previous)
        assert [s["turn"] for s in merged["turnSignals"]] == [1, 2, 3]
        assert merged["turnSignals"][2]["phase"] == "intent_clarify"
        assert merged["turnSignals"][2]["axisMaturity"]["problemAndAudience"] == 0.5

    def test_inputs_not_mutated(self) -> None:
        """不可變原則：incoming 與 previous 都不被就地修改，回傳的是新物件。"""
        incoming = _session()
        previous = _session()
        previous["turnSignals"] = [
            {"turn": 1, "phase": "intent_open", "axisMaturity": previous["axisMaturity"]}
        ]
        merged = merge_turn_signals(incoming, previous)
        assert "turnSignals" not in incoming
        assert len(previous["turnSignals"]) == 1
        assert merged is not incoming
        # 深拷貝：改回傳值不影響輸入
        merged["turnSignals"][0]["turn"] = 99
        assert previous["turnSignals"][0]["turn"] == 1

    def test_incoming_with_explicit_turn_signals_respected(self) -> None:
        """呼叫端自帶 turnSignals（重放或遷移整份重建）→ 原樣照寫，不再追加。"""
        incoming = _session()
        incoming["turnSignals"] = [
            {"turn": 1, "phase": "intent_open", "axisMaturity": incoming["axisMaturity"]}
        ]
        previous = _session()
        previous["turnSignals"] = [
            {"turn": 1, "phase": "ops", "axisMaturity": previous["axisMaturity"]},
            {"turn": 2, "phase": "ops", "axisMaturity": previous["axisMaturity"]},
        ]
        merged = merge_turn_signals(incoming, previous)
        assert merged["turnSignals"] == incoming["turnSignals"]
        assert merged["turnSignals"] is not incoming["turnSignals"]  # 仍是拷貝

    def test_identical_signal_not_appended_twice(self) -> None:
        """連續相同訊號不重記：同一訊號重複落盤（重試、同輪寫兩次）只留一筆。"""
        previous = merge_turn_signals(_session(), None)
        merged = merge_turn_signals(_session(), previous)
        assert [s["turn"] for s in merged["turnSignals"]] == [1]

    def test_snapshot_omits_absent_intent_category(self) -> None:
        """incoming 缺 intentCategory 時快照不硬塞（缺欄位由 schema 驗證去把關）。"""
        incoming = _session()
        del incoming["intentCategory"]
        merged = merge_turn_signals(incoming, None)
        assert "intentCategory" not in merged["turnSignals"][0]

    def test_noncontiguous_history_continues_from_last_turn(self) -> None:
        """既有軌跡不連續（重建路徑合法產生 [5,6]）→ 新快照接續 turn=7，不倒退撞號。

        用筆數＋1 會算出 3，golden replay 按 turn 排序就錯亂；
        接續最後一筆的 turn＋1 才保住 schema 描述的單調遞增口徑。
        """
        previous = _session()
        previous["turnSignals"] = [
            {"turn": 5, "phase": "intent_open", "axisMaturity": previous["axisMaturity"]},
            {"turn": 6, "phase": "intent_open", "axisMaturity": previous["axisMaturity"]},
        ]
        incoming = _session(phase="intent_clarify", pa=0.5)
        merged = merge_turn_signals(incoming, previous)
        assert [s["turn"] for s in merged["turnSignals"]] == [5, 6, 7]

    def test_malformed_last_entry_falls_back_to_count(self) -> None:
        """最後一筆不合規（拿不到合法 turn）→ 序號退回筆數＋1，且不噴例外。

        純函式只組物件不驗證；這種壞軌跡最終會被呼叫端的 schema 驗證
        與丟棄重來機制處理掉，這裡只保證組物件本身不會炸。
        """
        previous = _session()
        previous["turnSignals"] = [{"phase": "intent_open"}]  # 缺 turn
        incoming = _session(phase="intent_clarify", pa=0.5)
        merged = merge_turn_signals(incoming, previous)
        assert merged["turnSignals"][-1]["turn"] == 2


# ---------------------------------------------------------------------------
# 2. 卷宗寫入器接線：write_dossier 的 session 落盤路徑
# ---------------------------------------------------------------------------


class TestWriteDossierTurnSignals:
    def test_first_write_creates_trajectory(self, tmp_path: Path) -> None:
        """第一次帶 session 落盤 → turnSignals 一筆、turn=1、快照正確。"""
        d = tmp_path / "demo"
        write_dossier(d, {"session": _session()})
        saved = _read_session(d)
        assert len(saved["turnSignals"]) == 1
        first = saved["turnSignals"][0]
        assert first["turn"] == 1
        assert first["phase"] == "intent_open"
        assert first["axisMaturity"]["problemAndAudience"] == 0.2

    def test_second_write_appends_and_preserves(self, tmp_path: Path) -> None:
        """第二次落盤 → 追加 turn=2，第一筆原樣保留（歷史不被整份覆蓋沖掉）。"""
        d = tmp_path / "demo"
        write_dossier(d, {"session": _session()})
        write_dossier(d, {"session": _session(phase="intent_clarify", pa=0.6)})
        saved = _read_session(d)
        assert [s["turn"] for s in saved["turnSignals"]] == [1, 2]
        assert saved["turnSignals"][0]["axisMaturity"]["problemAndAudience"] == 0.2
        assert saved["turnSignals"][1]["phase"] == "intent_clarify"
        assert saved["phase"] == "intent_clarify"  # 頂層仍是最新狀態

    def test_rerun_same_update_is_idempotent(self, tmp_path: Path) -> None:
        """重跑同一 update → session.json 位元不變（沿用寫入器的冪等不變式）。"""
        d = tmp_path / "demo"
        write_dossier(d, {"session": _session()})
        first_bytes = (d / ".design" / "session.json").read_bytes()
        write_dossier(d, {"session": _session()})
        assert (d / ".design" / "session.json").read_bytes() == first_bytes

    def test_update_object_not_mutated(self, tmp_path: Path) -> None:
        """不可變原則：write_dossier 不就地修改呼叫端的 update／session。"""
        d = tmp_path / "demo"
        update = {"session": _session()}
        write_dossier(d, update)
        assert "turnSignals" not in update["session"]

    def test_corrupt_previous_session_restarts_trajectory(self, tmp_path: Path) -> None:
        """舊 session.json 壞掉（非法 JSON）→ 新落盤照樣成功，軌跡從 1 重新累積。

        與 SKILL.md 對壞檔「改名重來」的復原行為一致：壞檔上沒有可信的歷史，
        誠實從頭累積，不因記軌跡這件事擋住合法的新狀態落盤。
        """
        d = tmp_path / "demo"
        (d / ".design").mkdir(parents=True)
        (d / ".design" / "session.json").write_text("{壞掉的", encoding="utf-8")
        write_dossier(d, {"session": _session()})
        saved = _read_session(d)
        assert [s["turn"] for s in saved["turnSignals"]] == [1]

    def test_corrupt_history_restarts_trajectory(self, tmp_path: Path) -> None:
        """舊檔是合法 JSON 但 turnSignals 被手改壞（turn=0）→ 比照壞 JSON 的待遇：
        丟棄舊軌跡、從頭累積，合法的新狀態照常落盤（不再每次整筆拒寫、永不自癒）。

        golden-replay-notes §8 的口徑：不因記軌跡這件事擋住合法的新狀態落盤。
        """
        d = tmp_path / "demo"
        (d / ".design").mkdir(parents=True)
        bad = _session()
        bad["turnSignals"] = [
            {"turn": 0, "phase": "intent_open", "axisMaturity": bad["axisMaturity"]}
        ]
        (d / ".design" / "session.json").write_text(
            json.dumps(bad, ensure_ascii=False), encoding="utf-8"
        )
        write_dossier(d, {"session": _session(pa=0.9)})
        saved = _read_session(d)
        assert [s["turn"] for s in saved["turnSignals"]] == [1]
        assert saved["turnSignals"][0]["axisMaturity"]["problemAndAudience"] == 0.9

    def test_invalid_incoming_session_still_fails_closed(self, tmp_path: Path) -> None:
        """壞的是本輪 update 本身（分數超界）→ 照樣整筆拒絕、舊檔一個位元組都沒動。

        「丟棄壞軌跡重來」只自癒舊檔的問題；新快照照常過 schema 驗證，
        驗不過不落盤（fail-closed 不因 C2 放寬而鬆動）。
        """
        d = tmp_path / "demo"
        (d / ".design").mkdir(parents=True)
        good = merge_turn_signals(_session(), None)
        original_text = json.dumps(good, ensure_ascii=False)
        (d / ".design" / "session.json").write_text(original_text, encoding="utf-8")
        with pytest.raises(SchemaValidationError):
            write_dossier(d, {"session": _session(pa=1.5)})  # 超出 [0,1]
        assert (d / ".design" / "session.json").read_text(encoding="utf-8") == original_text

    def test_utf16_previous_session_restarts_trajectory(self, tmp_path: Path) -> None:
        """舊檔被以 UTF-16 重存（PowerShell 5.1 Out-File 預設）→ 不噴 traceback，
        比照壞檔：軌跡從頭累積、合法的新狀態照常落盤。

        修 C1 前這裡會讓 UnicodeDecodeError 一路穿出 write_dossier。
        """
        d = tmp_path / "demo"
        (d / ".design").mkdir(parents=True)
        good = merge_turn_signals(_session(), None)
        (d / ".design" / "session.json").write_text(
            json.dumps(good, ensure_ascii=False), encoding="utf-16"
        )
        write_dossier(d, {"session": _session(phase="intent_clarify", pa=0.6)})
        saved = _read_session(d)
        assert [s["turn"] for s in saved["turnSignals"]] == [1]
        assert saved["turnSignals"][0]["phase"] == "intent_clarify"

    def test_utf8_bom_previous_session_history_preserved(self, tmp_path: Path) -> None:
        """舊檔是 UTF-8 但帶 BOM（PowerShell 存檔常見）→ 內容其實完好，
        應容忍 BOM、續接既有軌跡，而不是誤判成壞檔丟棄歷史。

        與 _load_catalog_by_id 用 utf-8-sig 的理由一致。
        """
        d = tmp_path / "demo"
        (d / ".design").mkdir(parents=True)
        good = merge_turn_signals(_session(), None)
        (d / ".design" / "session.json").write_text(
            json.dumps(good, ensure_ascii=False), encoding="utf-8-sig"
        )
        write_dossier(d, {"session": _session(phase="intent_clarify", pa=0.6)})
        saved = _read_session(d)
        assert [s["turn"] for s in saved["turnSignals"]] == [1, 2]
        assert saved["turnSignals"][1]["phase"] == "intent_clarify"

    def test_noncontiguous_history_on_disk_no_turn_collision(self, tmp_path: Path) -> None:
        """舊檔軌跡不連續（自帶 turnSignals 重建路徑合法產生 [5,6]）→
        下一筆接續 turn=7，不會倒退撞號寫出 turn=3。
        """
        d = tmp_path / "demo"
        rebuilt = _session()
        rebuilt["turnSignals"] = [
            {"turn": 5, "phase": "intent_open", "axisMaturity": rebuilt["axisMaturity"]},
            {"turn": 6, "phase": "intent_open", "axisMaturity": rebuilt["axisMaturity"]},
        ]
        write_dossier(d, {"session": rebuilt})  # 重建路徑：原樣落盤
        write_dossier(d, {"session": _session(phase="intent_clarify", pa=0.7)})
        saved = _read_session(d)
        assert [s["turn"] for s in saved["turnSignals"]] == [5, 6, 7]

    def test_explicit_turn_signals_written_verbatim(self, tmp_path: Path) -> None:
        """update 的 session 自帶 turnSignals → 原樣落盤（重放／遷移整份重建路徑）。"""
        d = tmp_path / "demo"
        write_dossier(d, {"session": _session()})  # 先累積一筆
        rebuilt = _session(phase="capability_split")
        rebuilt["turnSignals"] = [
            {"turn": 1, "phase": "capability_split", "axisMaturity": rebuilt["axisMaturity"]}
        ]
        write_dossier(d, {"session": rebuilt})
        saved = _read_session(d)
        assert saved["turnSignals"] == rebuilt["turnSignals"]
