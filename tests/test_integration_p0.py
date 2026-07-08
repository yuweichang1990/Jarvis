"""P0 整合測試：元件接「真資料檔」互相咬合（波次 4）。

單元測試各自用 fixture 保持隔離；這支專門驗「真 catalog／真規則表／真 StageGuide」
之間的接縫——2026-07-04 整合時抓到的兩個縫（router 預設路徑數錯層、
checker fixture 圖名與真目錄對不上）都在這裡釘成回歸測試。
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPTS = REPO / "src" / "jarvis" / "scripts"
DATA = REPO / "src" / "jarvis" / "data"
FIXTURES = Path(__file__).parent / "fixtures"


def _run(script: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / script), *args],
        capture_output=True, text=True, encoding="utf-8", cwd=str(REPO),
    )


def test_real_catalog_has_23_entries_and_bridge_is_only_p0() -> None:
    catalog = json.loads((DATA / "catalog.json").read_text(encoding="utf-8"))
    assert len(catalog) == 23
    p0 = [e["id"] for e in catalog if e["priority"] == "P0"]
    assert p0 == ["bridge"]


def test_router_default_paths_resolve_real_data() -> None:
    """回歸：router 預設路徑曾數錯層（parents[2]→src/data），不帶 --catalog 必須能跑。"""
    signal = json.dumps({
        "phase": "intent_open",
        "axisMaturity": {"problemAndAudience": 0.1, "userFlow": 0.1, "businessValue": 0.1},
        "intentCategory": "unclear",
    })
    proc = _run("router.py", "--signal", signal)
    assert proc.returncode == 0, proc.stderr
    result = json.loads(proc.stdout)
    assert result["primary"]["id"] == "bridge"


def test_router_real_rules_arch_design_data_to_er() -> None:
    signal = json.dumps({
        "phase": "arch_design",
        "axisMaturity": {"problemAndAudience": 0.9, "userFlow": 0.8, "businessValue": 0.7},
        "intentCategory": "data",
    })
    proc = _run("router.py", "--signal", signal)
    assert proc.returncode == 0, proc.stderr
    result = json.loads(proc.stdout)
    assert result["primary"]["id"] == "er"
    assert [a["id"] for a in result["alternatives"]] == ["data-flow"]


def test_router_p1_rules_cover_all_six_intent_diagrams() -> None:
    """P1 覆蓋：六張意圖圖都要能從真規則表端出來（primary 或替代）。"""
    cases = [
        ({"phase": "intent_clarify", "intentCategory": "user_flow"}, "journey"),
        ({"phase": "intent_clarify", "intentCategory": "who_or_pain"}, "impact-map"),
        ({"phase": "intent_clarify", "intentCategory": "business_value"}, "impact-map"),
        ({"phase": "capability_split", "intentCategory": "capability"}, "story-map"),
        ({"phase": "capability_split", "intentCategory": "business_value"}, "value-stream"),
    ]
    reachable: set[str] = set()
    for partial, expected_primary in cases:
        signal = json.dumps({
            **partial,
            "axisMaturity": {"problemAndAudience": 0.8, "userFlow": 0.8, "businessValue": 0.8},
        })
        proc = _run("router.py", "--signal", signal)
        assert proc.returncode == 0, proc.stderr
        result = json.loads(proc.stdout)
        assert result["primary"]["id"] == expected_primary
        reachable.add(result["primary"]["id"])
        reachable.update(a["id"] for a in result["alternatives"])
    assert {"journey", "impact-map", "use-case", "story-map",
            "value-stream", "capability-map"} <= reachable


def test_router_request_flow_reachable_as_alternative() -> None:
    """回歸（乾淨視角測試發現）：request-flow 原本從任何規則都端不出來，現為互動類備案。"""
    signal = json.dumps({
        "phase": "arch_design", "intentCategory": "interaction",
        "axisMaturity": {"problemAndAudience": 0.9, "userFlow": 0.9, "businessValue": 0.9},
    })
    proc = _run("router.py", "--signal", signal)
    assert proc.returncode == 0, proc.stderr
    result = json.loads(proc.stdout)
    assert result["primary"]["id"] == "sequence"
    assert "request-flow" in [a["id"] for a in result["alternatives"]]


def test_every_catalog_diagram_reachable_from_rules() -> None:
    """不變式（一般化守護）：目錄裡每張圖都要能從某條規則端出來。

    白話：request-flow 曾經「目錄有、規則端不出來」卻沒有測試會紅，
    靠人工乾淨視角測試才抓到。這裡直接拿真規則表引用的全部圖 id
    （primary ∪ alternatives）與真目錄全 id 取差集——唯一允許的例外是
    network（使用者點菜、不經路由器）。之後加圖忘了接規則、或修規則
    砍掉某張圖的最後一條路，這條會當場紅。
    """
    catalog = json.loads((DATA / "catalog.json").read_text(encoding="utf-8"))
    rules = json.loads((DATA / "router-rules.json").read_text(encoding="utf-8"))
    routable = {r["primary"] for r in rules} | {
        alt for r in rules for alt in r.get("alternatives", [])
    }
    unreachable = {entry["id"] for entry in catalog} - routable
    assert unreachable == {"network"}, (
        "這些圖從任何規則都端不出來"
        f"（若是刻意的點菜圖，請把例外加進本測試並說明理由）：{sorted(unreachable)}"
    )


def test_router_p3_drilldown_and_ops_reachability() -> None:
    """P3 覆蓋：C4 下鑽與維運圖能從真規則表端出來（network 屬使用者點菜，不經路由器）。"""
    cases = [
        ({"phase": "arch_drilldown", "intentCategory": "structure"}, "c4-container"),
        ({"phase": "arch_drilldown", "intentCategory": "dependency"}, "c4-component"),
        ({"phase": "ops", "intentCategory": "ops_concern"}, "deployment"),
    ]
    reachable: set[str] = set()
    for partial, expected_primary in cases:
        signal = json.dumps({
            **partial,
            "axisMaturity": {"problemAndAudience": 0.9, "userFlow": 0.9, "businessValue": 0.9},
        })
        proc = _run("router.py", "--signal", signal)
        assert proc.returncode == 0, proc.stderr
        result = json.loads(proc.stdout)
        assert result["primary"]["id"] == expected_primary
        reachable.add(result["primary"]["id"])
        reachable.update(a["id"] for a in result["alternatives"])
    assert {"c4-container", "c4-context", "c4-component", "c4-code",
            "deployment", "scalability", "ha"} <= reachable


def test_checker_violating_fixture_against_real_catalog() -> None:
    """回歸：violating fixture 的圖名必須與真目錄對得上，R1＋R3 恰好 2 條。"""
    proc = _run(
        "check_transcript.py",
        str(FIXTURES / "transcripts" / "transcript-violating.json"),
    )
    assert proc.returncode == 1, proc.stdout + proc.stderr
    rules = [json.loads(line)["rule"] for line in proc.stdout.strip().splitlines()]
    assert sorted(rules) == ["R1", "R3"]


def test_checker_clean_fixture_against_real_catalog() -> None:
    proc = _run(
        "check_transcript.py",
        str(FIXTURES / "transcripts" / "transcript-clean.json"),
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_dossier_update_bridge_against_real_catalog(tmp_path: Path) -> None:
    """PLAN C-05 驗收情境 1，用真目錄（近似註記由 catalog 自動帶入）。"""
    dossier = tmp_path / "demo"
    proc = _run(
        "dossier.py", "write",
        "--dossier", str(dossier),
        "--update", str(FIXTURES / "update_bridge.json"),
    )
    assert proc.returncode == 0, proc.stderr
    assert (dossier / "intent.md").exists()
    assert (dossier / "diagrams" / "00-bridge.mmd").exists()
    readme = (dossier / "README.md").read_text(encoding="utf-8")
    assert "開場橋接圖" in readme
    assert "無原生橋接圖型別" in readme  # 近似括號註記從真目錄帶入


def test_stage_guide_default_base_dir() -> None:
    proc = _run("stage_guide.py", "--stage", "intent_open")
    assert proc.returncode == 0, proc.stderr
    guide = json.loads(proc.stdout)
    assert guide["referenceQuestions"][0] == "用你自己的話跟我說，你想做什麼？"


def test_all_intent_stages_have_stage_guides() -> None:
    """回歸（P1 驗收抽查發現）：意圖半三站都要有 StageGuide，禁區才會隨階段載入。"""
    for stage in ("intent_open", "intent_clarify", "capability_split",
                  "arch_design", "arch_drilldown", "ops"):
        proc = _run("stage_guide.py", "--stage", stage)
        assert proc.returncode == 0, f"{stage}: {proc.stderr}"
        guide = json.loads(proc.stdout)
        assert guide["stageId"] == stage
        joined = "，".join(guide["notGoals"])
        if stage != "intent_open":
            assert "誘導" in joined  # 不把答案放進問句的禁區必須在場
