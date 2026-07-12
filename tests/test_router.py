"""測試 C-03 決定性選圖路由器。

使用 tests/fixtures/router/ 下的 mini catalog 與 rules fixture，
不讀 assets/ 下的真實檔案（那是平行元件 C-02 的產出）。

測試涵蓋：
- arch_design + data + axisMaturity 全 0.8 → er + [data-flow]
- intent_open + unclear → bridge + 空備案
- 同輸入兩次，深等值（決定性）
- maturityGate 未達 → 規則跳過（繼續比對下條）
- maturityGate 達到 → 規則命中（不落到下一條）
- 無命中 → NoRouteError
- 規則引用不存在的 id → RouterRuleError
- CLI：命中 exit 0、無命中 exit 3、phase 非法 exit 2

註：fixtures/router/catalog.json 的 journey 條目仍標 fidelity=native（舊判準）是
刻意保留——路由測試驗的是「查表選圖」邏輯、不讀 fidelity；journey 依 ADR-12／
T-19 重標為 approximate 只落在真實 assets/catalog.json，由 tests/test_catalog.py
鎖住。真實規則的 FR-43 命中案例見本檔末的 TestFR43ArchContextGuarantee。
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加入 sys.path，所以可直接 import
from router import NoRouteError, RouterRuleError, load_catalog_from_file, route

# Fixture 路徑（相對本測試檔）
_FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures" / "router"
_FIXTURE_CATALOG = _FIXTURE_DIR / "catalog.json"
_FIXTURE_RULES = _FIXTURE_DIR / "rules.json"

# CLI 腳本位置
_CLI_SCRIPT = (
    Path(__file__).resolve().parents[1] / "src" / "jarvis" / "scripts" / "router.py"
)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture()
def mini_catalog() -> tuple[dict, ...]:
    """載入 mini fixture catalog（經 validate('catalog') 驗證）。"""
    return load_catalog_from_file(_FIXTURE_CATALOG)


@pytest.fixture()
def mini_rules() -> list[dict]:
    """載入 mini fixture rules（結構驗證在 route() 呼叫時才做）。"""
    return json.loads(_FIXTURE_RULES.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# 共用訊號輔助
# ---------------------------------------------------------------------------


def _signal(
    phase: str,
    intent: str,
    paa: float = 0.5,
    uf: float = 0.5,
    bv: float = 0.5,
) -> dict:
    """建構合法 SessionState 訊號（三軸成熟度）。"""
    return {
        "phase": phase,
        "intentCategory": intent,
        "axisMaturity": {
            "problemAndAudience": paa,
            "userFlow": uf,
            "businessValue": bv,
        },
    }


# ---------------------------------------------------------------------------
# 情境一：arch_design + data + axisMaturity 全 0.8 → er + [data-flow]
# ---------------------------------------------------------------------------


class TestArchDesignDataRoute:
    """mini rules 中 rule 3（有 maturityGate 0.9）gate 未達（0.8 < 0.9），
    跳到 rule 4（無 gate）命中：primary=er、alternatives=[data-flow]。
    """

    def test_primary_id(self, mini_catalog: tuple, mini_rules: list) -> None:
        sig = _signal("arch_design", "data", paa=0.8, uf=0.8, bv=0.8)
        result = route(sig, mini_rules, mini_catalog)
        assert result["primary"]["id"] == "er"

    def test_alternatives_ids(self, mini_catalog: tuple, mini_rules: list) -> None:
        sig = _signal("arch_design", "data", paa=0.8, uf=0.8, bv=0.8)
        result = route(sig, mini_rules, mini_catalog)
        assert [a["id"] for a in result["alternatives"]] == ["data-flow"]


# ---------------------------------------------------------------------------
# 情境二：intent_open + intentCategory=unclear → bridge + 空備案
# ---------------------------------------------------------------------------


class TestIntentOpenRoute:
    def test_primary_id(self, mini_catalog: tuple, mini_rules: list) -> None:
        sig = _signal("intent_open", "unclear", paa=0.1, uf=0.1, bv=0.1)
        result = route(sig, mini_rules, mini_catalog)
        assert result["primary"]["id"] == "bridge"

    def test_alternatives_empty(self, mini_catalog: tuple, mini_rules: list) -> None:
        sig = _signal("intent_open", "unclear", paa=0.1, uf=0.1, bv=0.1)
        result = route(sig, mini_rules, mini_catalog)
        assert result["alternatives"] == []


# ---------------------------------------------------------------------------
# 情境三：決定性——同一輸入呼叫兩次結果深等值
# ---------------------------------------------------------------------------


class TestDeterminism:
    def test_same_result_twice(self, mini_catalog: tuple, mini_rules: list) -> None:
        sig = _signal("arch_design", "data", paa=0.8, uf=0.8, bv=0.8)
        result_a = route(sig, mini_rules, mini_catalog)
        result_b = route(sig, mini_rules, mini_catalog)
        assert result_a == result_b

    def test_return_is_deep_copy(self, mini_catalog: tuple, mini_rules: list) -> None:
        """修改回傳值不得影響下次呼叫（immutability：回傳 deep copy）。"""
        sig = _signal("intent_open", "unclear")
        result = route(sig, mini_rules, mini_catalog)
        original_id = result["primary"]["id"]
        result["primary"]["id"] = "mutated"  # 就地改回傳值
        result2 = route(sig, mini_rules, mini_catalog)
        assert result2["primary"]["id"] == original_id


# ---------------------------------------------------------------------------
# 情境四：maturityGate 門檻
# ---------------------------------------------------------------------------


class TestMaturityGate:
    def test_gate_not_met_skips_rule(
        self, mini_catalog: tuple, mini_rules: list
    ) -> None:
        """maturityGate 未達 → 該規則跳過，繼續比對下一條。

        rule 3：arch_design + data + gate(problemAndAudience >= 0.9) → journey
        rule 4：arch_design + data（無 gate）                         → er
        訊號 paa=0.5 → gate 未達 → rule 3 跳過 → rule 4 命中 → er
        """
        sig = _signal("arch_design", "data", paa=0.5, uf=0.5, bv=0.5)
        result = route(sig, mini_rules, mini_catalog)
        assert result["primary"]["id"] == "er"  # 不是 journey

    def test_gate_met_rule_fires(
        self, mini_catalog: tuple, mini_rules: list
    ) -> None:
        """maturityGate 達到門檻 → rule 3 先命中，回傳 journey（不落到 rule 4）。"""
        sig = _signal("arch_design", "data", paa=0.95, uf=0.8, bv=0.8)
        result = route(sig, mini_rules, mini_catalog)
        assert result["primary"]["id"] == "journey"


# ---------------------------------------------------------------------------
# 情境五：無命中 → NoRouteError
# ---------------------------------------------------------------------------


class TestNoRoute:
    def test_no_match_raises(self, mini_catalog: tuple, mini_rules: list) -> None:
        """capability_split + capability → mini rules 無此組合 → NoRouteError。"""
        sig = _signal("capability_split", "capability")
        with pytest.raises(NoRouteError):
            route(sig, mini_rules, mini_catalog)


# ---------------------------------------------------------------------------
# 情境六：規則表不合法 → RouterRuleError（整份拒用）
# ---------------------------------------------------------------------------


class TestInvalidRules:
    def test_nonexistent_primary_id(self, mini_catalog: tuple) -> None:
        """primary 引用不存在於 catalog 的 id → RouterRuleError。"""
        bad_rules = [
            {"when": {"phase": "intent_open"}, "primary": "ghost-id", "alternatives": []}
        ]
        sig = _signal("intent_open", "unclear")
        with pytest.raises(RouterRuleError):
            route(sig, bad_rules, mini_catalog)

    def test_nonexistent_alternative_id(self, mini_catalog: tuple) -> None:
        """alternatives 中有不存在的 id → RouterRuleError。"""
        bad_rules = [
            {
                "when": {"phase": "intent_open"},
                "primary": "bridge",
                "alternatives": ["ghost-alt"],
            }
        ]
        sig = _signal("intent_open", "unclear")
        with pytest.raises(RouterRuleError):
            route(sig, bad_rules, mini_catalog)

    def test_too_many_alternatives(self, mini_catalog: tuple) -> None:
        """alternatives 超過 2 條 → RouterRuleError。"""
        bad_rules = [
            {
                "when": {"phase": "intent_open"},
                "primary": "bridge",
                "alternatives": ["journey", "er", "data-flow"],  # 3 條，超限
            }
        ]
        sig = _signal("intent_open", "unclear")
        with pytest.raises(RouterRuleError):
            route(sig, bad_rules, mini_catalog)

    def test_invalid_phase_in_rules(self, mini_catalog: tuple) -> None:
        """規則的 when.phase 非法 → RouterRuleError（整份拒用）。"""
        bad_rules = [
            {"when": {"phase": "not_a_phase"}, "primary": "bridge", "alternatives": []}
        ]
        sig = _signal("intent_open", "unclear")
        with pytest.raises(RouterRuleError):
            route(sig, bad_rules, mini_catalog)


# ---------------------------------------------------------------------------
# 情境七：CLI 驗收
# ---------------------------------------------------------------------------


class TestCLI:
    """CLI 驗收情境：exit 0 命中、exit 3 無命中、exit 2 訊號 phase 非法。"""

    def _run(self, signal_json: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [
                sys.executable,
                str(_CLI_SCRIPT),
                "--signal",
                signal_json,
                "--rules",
                str(_FIXTURE_RULES),
                "--catalog",
                str(_FIXTURE_CATALOG),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )

    def test_exit_0_on_match(self) -> None:
        """命中 → exit 0，stdout 可解析為 JSON 且 primary.id == bridge。"""
        proc = self._run(
            '{"phase":"intent_open","intentCategory":"unclear",'
            '"axisMaturity":{"problemAndAudience":0.1,"userFlow":0.1,"businessValue":0.1}}'
        )
        assert proc.returncode == 0
        out = json.loads(proc.stdout)
        assert out["primary"]["id"] == "bridge"

    def test_exit_3_on_no_match(self) -> None:
        """無命中 → exit 3。"""
        proc = self._run(
            '{"phase":"capability_split","intentCategory":"capability",'
            '"axisMaturity":{"problemAndAudience":0.5,"userFlow":0.5,"businessValue":0.5}}'
        )
        assert proc.returncode == 3

    def test_exit_2_on_invalid_signal_phase(self) -> None:
        """訊號 phase 非法 → exit 2；stderr 走兩行制信封（白話行含欄位路徑＋原文行）。"""
        proc = self._run(
            '{"phase":"nope","intentCategory":"unclear",'
            '"axisMaturity":{"problemAndAudience":0.1,"userFlow":0.1,"businessValue":0.1}}'
        )
        assert proc.returncode == 2
        lines = [ln for ln in proc.stderr.splitlines() if ln.strip()]
        assert len(lines) == 2, f"stderr 應為兩行制信封：{proc.stderr!r}"
        assert "$.phase" in lines[0], "白話行必須保留出錯欄位路徑"
        assert "is not one of" not in lines[0], "英文原文不得出現在白話行"
        assert lines[1].startswith("原文："), "第二行是原文日誌行"

    def test_help_shows_minimal_example_and_schema_pointer(self) -> None:
        """--help 要給「最小可用範例」＋指向 schema 定義檔（新手照抄就能跑）。

        白話：乾淨視角測試發現，光看參數說明不知道 --signal-file 的 JSON
        長什麼樣。所以 --help 的結尾（epilog）要有一份可直接照抄的訊號
        內容範例，並告訴人完整欄位定義在 session.schema.json。
        """
        proc = subprocess.run(
            [sys.executable, str(_CLI_SCRIPT), "--help"],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        assert proc.returncode == 0
        # 範例要含訊號三件套的欄位名，照抄即可用
        assert '"phase"' in proc.stdout
        assert '"intentCategory"' in proc.stdout
        assert '"axisMaturity"' in proc.stdout
        assert "--signal-file" in proc.stdout
        # 指向完整欄位定義
        assert "session.schema.json" in proc.stdout


# ---------------------------------------------------------------------------
# 情境八：FR-43——架構半開場保證系統脈絡圖（用真實 assets 規則）
#
# 與其他情境不同，這一組讀真實 assets/router-rules.json + catalog.json，因為
# FR-43 規則是 T-19 的交付物本身，回歸要鎖在出貨的實檔上（不是 mini fixture）。
# 「無脈絡圖才出、已有就不疊加」由引擎的最少圖原則守（同 bridge 的 FR-10）；
# 路由規則只負責把「進入架構半、尚無特定架構意圖」的訊號映到 c4-context。
# ---------------------------------------------------------------------------


class TestFR43ArchContextGuarantee:
    """FR-43：arch_design 一般意圖 → c4-context；特定意圖規則排在其前仍先命中。"""

    @staticmethod
    def _real() -> tuple[list, tuple]:
        from router import (
            _DEFAULT_CATALOG_PATH,
            _DEFAULT_RULES_PATH,
            load_catalog_from_file,
            load_rules_from_file,
        )

        return (
            load_rules_from_file(_DEFAULT_RULES_PATH),
            load_catalog_from_file(_DEFAULT_CATALOG_PATH),
        )

    def test_arch_design_general_intent_routes_to_c4_context(self) -> None:
        rules, catalog = self._real()
        sig = _signal("arch_design", "unclear", paa=0.8, uf=0.8, bv=0.8)
        result = route(sig, rules, catalog)
        assert result["primary"]["id"] == "c4-context"
        assert result["alternatives"] == []

    def test_specific_arch_design_rules_still_win(self) -> None:
        """FR-43 規則排在特定 arch_design 規則之後：具體意圖仍先命中，不被遮蔽。"""
        rules, catalog = self._real()
        assert (
            route(_signal("arch_design", "data", 0.8, 0.8, 0.8), rules, catalog)[
                "primary"
            ]["id"]
            == "er"
        )
        assert (
            route(_signal("arch_design", "structure", 0.8, 0.8, 0.8), rules, catalog)[
                "primary"
            ]["id"]
            == "high-level-arch"
        )


# ---------------------------------------------------------------------------
# 情境十：載入輔助的錯誤訊息走白話兩行制信封
# （決策 2026-07-12-error-plain-language-layer：白話行＋「原文：」行；
#   例外型別與 exit code 不變，仍是 RouterRuleError）
# ---------------------------------------------------------------------------


from router import load_rules_from_file  # noqa: E402


class TestLoadErrorPlainLanguage:
    def _assert_envelope(self, message: str) -> list[str]:
        lines = message.splitlines()
        assert len(lines) == 2, f"應為兩行制信封，實際：{message!r}"
        assert lines[1].startswith("原文："), f"第二行應為原文行：{lines[1]!r}"
        return lines

    def test_catalog_missing_file_plain(self, tmp_path: Path) -> None:
        """catalog 檔不存在 → 白話「讀不到」句（含路徑），原文降到第二行。"""
        missing = tmp_path / "no-such-catalog.json"
        with pytest.raises(RouterRuleError) as excinfo:
            load_catalog_from_file(missing)
        lines = self._assert_envelope(str(excinfo.value))
        assert "讀不到" in lines[0]
        assert str(missing) in lines[0]
        assert "Errno" not in lines[0]

    def test_catalog_broken_json_plain(self, tmp_path: Path) -> None:
        """catalog 檔不是合法 JSON → 白話句指出行列位置，英文原文只在第二行。"""
        bad = tmp_path / "catalog.json"
        bad.write_text("[{,]", encoding="utf-8")
        with pytest.raises(RouterRuleError) as excinfo:
            load_catalog_from_file(bad)
        lines = self._assert_envelope(str(excinfo.value))
        assert "JSON 寫壞了" in lines[0]
        assert str(bad) in lines[0]
        assert "Expecting" not in lines[0]
        assert "Expecting" in lines[1]

    def test_catalog_schema_invalid_plain(self, tmp_path: Path) -> None:
        """catalog JSON 合法但不符 schema → 白話句保留 $ 欄位路徑，原文在第二行。"""
        bad = tmp_path / "catalog.json"
        bad.write_text('[{"id": "x"}]', encoding="utf-8")
        with pytest.raises(RouterRuleError) as excinfo:
            load_catalog_from_file(bad)
        lines = self._assert_envelope(str(excinfo.value))
        assert "$" in lines[0], f"白話句應保留欄位路徑：{lines[0]!r}"
        assert "資料檢查沒過" in lines[0]

    def test_rules_missing_file_plain(self, tmp_path: Path) -> None:
        """rules 檔不存在 → 白話「讀不到」句（含路徑）。"""
        missing = tmp_path / "no-such-rules.json"
        with pytest.raises(RouterRuleError) as excinfo:
            load_rules_from_file(missing)
        lines = self._assert_envelope(str(excinfo.value))
        assert "讀不到" in lines[0]
        assert str(missing) in lines[0]

    def test_rules_broken_json_plain(self, tmp_path: Path) -> None:
        """rules 檔不是合法 JSON → 白話句＋原文行。"""
        bad = tmp_path / "rules.json"
        bad.write_text("{{{{", encoding="utf-8")
        with pytest.raises(RouterRuleError) as excinfo:
            load_rules_from_file(bad)
        lines = self._assert_envelope(str(excinfo.value))
        assert "JSON 寫壞了" in lines[0]
        assert str(bad) in lines[0]
        assert "Expecting" not in lines[0]
