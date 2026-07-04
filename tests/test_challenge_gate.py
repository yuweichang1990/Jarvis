"""tests/test_challenge_gate.py — C-12 質詰閘門 TDD（先測後實作）。

驗收情境（照 PLAN.md C-12 ＋ spec/09 ADR-5）：
  1. low → challenge False（低價值質詰不打擊士氣）
  2. medium → challenge False 且 reason 非空（由取捨問句處理，不動用盤問）
  3. high → challenge True
  4. high ＋ already_challenged_this_turn=True → challenge False（一輪最多一條節流）
  5. 非法 severity → raise GateError；CLI exit 2
  6. 決定性：同輸入同輸出（含兩次呼叫值相等）
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
from challenge_gate import GateError, should_challenge

_CLI_SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "src"
    / "jarvis"
    / "scripts"
    / "challenge_gate.py"
)


# ---------------------------------------------------------------------------
# 1. 純函式：各 severity 的基本行為
# ---------------------------------------------------------------------------


class TestShouldChallengeLow:
    """低風險主張：永不觸發質詰，守住士氣。"""

    def test_low_returns_false(self) -> None:
        """severity=low → challenge=False。"""
        result = should_challenge("low")
        assert result["challenge"] is False

    def test_low_has_reason(self) -> None:
        """回傳值含 reason 欄位（字串，可為空）。"""
        result = should_challenge("low")
        assert "reason" in result
        assert isinstance(result["reason"], str)

    def test_low_already_challenged_still_false(self) -> None:
        """already_challenged_this_turn 不影響 low 的結果。"""
        result = should_challenge("low", already_challenged_this_turn=True)
        assert result["challenge"] is False


class TestShouldChallengeMedium:
    """中風險主張：由取捨問句處理，不動盤問；reason 必須講清楚。"""

    def test_medium_returns_false(self) -> None:
        """severity=medium → challenge=False。"""
        result = should_challenge("medium")
        assert result["challenge"] is False

    def test_medium_reason_nonempty(self) -> None:
        """中風險的 reason 必須非空（說明為何改走取捨問句）。"""
        result = should_challenge("medium")
        assert result["reason"].strip() != ""

    def test_medium_already_challenged_still_false(self) -> None:
        """already_challenged_this_turn 不影響 medium 的結果。"""
        result = should_challenge("medium", already_challenged_this_turn=True)
        assert result["challenge"] is False


class TestShouldChallengeHigh:
    """高風險主張：未節流時觸發質詰；同輪第二條被擋下。"""

    def test_high_returns_true(self) -> None:
        """severity=high 且未節流 → challenge=True。"""
        result = should_challenge("high")
        assert result["challenge"] is True

    def test_high_has_reason(self) -> None:
        """回傳值含 reason 欄位。"""
        result = should_challenge("high")
        assert "reason" in result
        assert isinstance(result["reason"], str)

    def test_high_already_challenged_throttled(self) -> None:
        """severity=high ＋ already_challenged_this_turn=True → challenge=False（節流）。"""
        result = should_challenge("high", already_challenged_this_turn=True)
        assert result["challenge"] is False

    def test_high_throttle_reason_nonempty(self) -> None:
        """被節流時 reason 也必須非空（說明節流原因）。"""
        result = should_challenge("high", already_challenged_this_turn=True)
        assert result["reason"].strip() != ""


# ---------------------------------------------------------------------------
# 2. 非法 severity → fail-closed（raise GateError）
# ---------------------------------------------------------------------------


class TestInvalidSeverity:
    """非法 severity 必須 fail-closed：raise GateError，而非靜默吞掉。"""

    @pytest.mark.parametrize(
        "bad_value",
        ["critical", "HIGH", "Low", "", "urgent", "none", "  ", "0"],
    )
    def test_invalid_raises_gate_error(self, bad_value: str) -> None:
        """不在 {low, medium, high} 的字串一律 raise GateError。"""
        with pytest.raises(GateError):
            should_challenge(bad_value)

    def test_invalid_does_not_return_value(self) -> None:
        """確認不會悄悄回傳預設值（如 False）來掩蓋錯誤。"""
        with pytest.raises(GateError):
            should_challenge("bogus")


# ---------------------------------------------------------------------------
# 3. 決定性驗證：同輸入同輸出
# ---------------------------------------------------------------------------


class TestDeterminism:
    """純函式性質：任何輸入兩次呼叫，結果完全一致。"""

    @pytest.mark.parametrize(
        "severity,already",
        [
            ("low", False),
            ("low", True),
            ("medium", False),
            ("medium", True),
            ("high", False),
            ("high", True),
        ],
    )
    def test_same_input_same_output(
        self, severity: str, already: bool
    ) -> None:
        """兩次呼叫同輸入，dict 值完全相等。"""
        first = should_challenge(severity, already)
        second = should_challenge(severity, already)
        assert first == second


# ---------------------------------------------------------------------------
# 4. CLI 介面測試
# ---------------------------------------------------------------------------


def _run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    """執行 CLI 並回傳 CompletedProcess；stdout/stderr 以 utf-8 解碼。"""
    return subprocess.run(
        [sys.executable, str(_CLI_SCRIPT), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


class TestCLI:
    """CLI：--severity low|medium|high [--already-challenged] → stdout JSON；非法 exit 2。"""

    def test_cli_low_exit_0(self) -> None:
        """--severity low → exit 0。"""
        proc = _run_cli("--severity", "low")
        assert proc.returncode == 0

    def test_cli_low_stdout_json(self) -> None:
        """--severity low → stdout 可解析為 JSON 且 challenge=False。"""
        proc = _run_cli("--severity", "low")
        data = json.loads(proc.stdout)
        assert data["challenge"] is False

    def test_cli_medium_exit_0(self) -> None:
        """--severity medium → exit 0。"""
        proc = _run_cli("--severity", "medium")
        assert proc.returncode == 0

    def test_cli_medium_reason_nonempty(self) -> None:
        """--severity medium → JSON reason 非空。"""
        proc = _run_cli("--severity", "medium")
        data = json.loads(proc.stdout)
        assert data["reason"].strip() != ""

    def test_cli_high_exit_0(self) -> None:
        """--severity high → exit 0。"""
        proc = _run_cli("--severity", "high")
        assert proc.returncode == 0

    def test_cli_high_challenge_true(self) -> None:
        """--severity high → challenge=True。"""
        proc = _run_cli("--severity", "high")
        data = json.loads(proc.stdout)
        assert data["challenge"] is True

    def test_cli_high_already_challenged_false(self) -> None:
        """--severity high --already-challenged → challenge=False（節流）。"""
        proc = _run_cli("--severity", "high", "--already-challenged")
        assert proc.returncode == 0
        data = json.loads(proc.stdout)
        assert data["challenge"] is False

    def test_cli_invalid_severity_exit_2(self) -> None:
        """非法 severity → exit 2。"""
        proc = _run_cli("--severity", "extreme")
        assert proc.returncode == 2

    def test_cli_invalid_severity_no_json(self) -> None:
        """非法 severity 時 stdout 不該是合法 JSON（保持 fail-closed 明確報錯）。"""
        proc = _run_cli("--severity", "critical")
        # 允許 stdout 空或含錯誤訊息，但不得是帶 challenge 的正常 JSON
        try:
            data = json.loads(proc.stdout)
            # 若解析成功，必定不含 challenge 鍵
            assert "challenge" not in data
        except json.JSONDecodeError:
            pass  # stdout 非 JSON → 符合預期

    def test_cli_missing_severity_nonzero(self) -> None:
        """缺少 --severity 參數 → 非 0 exit code（argparse 預設行為）。"""
        proc = _run_cli()
        assert proc.returncode != 0
