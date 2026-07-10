"""C-04 StageGuide 資料與載入器的測試（TDD：先紅後綠）。

測試清單：
1. 載入 intent_open 得到含 goal／notGoals／referenceQuestions／hardRails／fallback 五欄的物件
2. fallback_question() 回傳「用你自己的話跟我說，你想做什麼？」
3. tmp base_dir 放 v1+v2 → 預設取 v2（最大版號）
4. load 不存在的 stage → StageGuideNotFoundError
5. CLI --stage nonexist → exit 2 且 stderr 有說明
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加入 sys.path，故可直接 import
from stage_guide import (
    StageGuideNotFoundError,
    fallback_question,
    load_stage_guide,
)

# 真實 stage-guides 目錄（測試一號：intent_open v1.json 是否完整）
# T-04 起兩形態共用資產搬到 repo 根的 assets/
_REPO_ROOT = Path(__file__).resolve().parent.parent
_REAL_BASE_DIR = _REPO_ROOT / "assets" / "stage-guides"

# 本測試自己的 fixtures 目錄
_FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures" / "stage_guide"


# ─────────────────────────────────────────────────────────────────────────────
# 測試 1：載入 intent_open 得到含五個必填欄位的物件
# ─────────────────────────────────────────────────────────────────────────────

def test_load_intent_open_has_five_required_fields() -> None:
    """載入真實的 intent_open v1.json，斷言五個必填欄位都存在。"""
    guide = load_stage_guide("intent_open", base_dir=_REAL_BASE_DIR)
    assert "goal" in guide, "缺少 goal 欄位"
    assert "notGoals" in guide, "缺少 notGoals 欄位"
    assert "referenceQuestions" in guide, "缺少 referenceQuestions 欄位"
    assert "hardRails" in guide, "缺少 hardRails 欄位"
    assert "fallback" in guide, "缺少 fallback 欄位"


def test_load_intent_open_stageId_matches() -> None:
    """載入的 stageId 應為 intent_open。"""
    guide = load_stage_guide("intent_open", base_dir=_REAL_BASE_DIR)
    assert guide["stageId"] == "intent_open"


# ─────────────────────────────────────────────────────────────────────────────
# 測試 2：fallback_question() 回傳正確的保底問句
# ─────────────────────────────────────────────────────────────────────────────

def test_fallback_question_returns_first_reference_question() -> None:
    """fallback_question() 必須回傳 referenceQuestions 的第一條。"""
    guide = load_stage_guide("intent_open", base_dir=_REAL_BASE_DIR)
    result = fallback_question(guide)
    assert result == "用你自己的話跟我說，你想做什麼？"


def test_fallback_question_with_custom_guide() -> None:
    """給任意 guide dict，fallback_question() 回傳 referenceQuestions[0]。"""
    guide = {
        "stageId": "test",
        "goal": "測試用",
        "notGoals": ["不做某事"],
        "referenceQuestions": ["第一題", "第二題"],
        "hardRails": ["規則一"],
        "fallback": "退回第一題",
    }
    assert fallback_question(guide) == "第一題"


# ─────────────────────────────────────────────────────────────────────────────
# 測試 3：tmp base_dir 放 v1+v2 → 預設取 v2（最大版號）
# ─────────────────────────────────────────────────────────────────────────────

@pytest.fixture()
def tmp_base_dir(tmp_path: Path) -> Path:
    """在 tmp_path 內建立 intent/test_stage/v1.json 與 v2.json 兩個版本。"""
    stage_dir = tmp_path / "intent" / "test_stage"
    stage_dir.mkdir(parents=True)

    base_guide = {
        "stageId": "test_stage",
        "goal": "測試版本挑選",
        "notGoals": ["不做某事"],
        "referenceQuestions": ["問題一"],
        "hardRails": ["規則一"],
        "fallback": "退回問題一",
    }

    # v1：version 欄位為 v1
    v1 = {**base_guide, "version": "v1"}
    (stage_dir / "v1.json").write_text(json.dumps(v1, ensure_ascii=False), encoding="utf-8")

    # v2：version 欄位為 v2，goal 加以區別
    v2 = {**base_guide, "version": "v2", "goal": "測試版本挑選（v2）"}
    (stage_dir / "v2.json").write_text(json.dumps(v2, ensure_ascii=False), encoding="utf-8")

    return tmp_path


def test_default_version_picks_highest(tmp_base_dir: Path) -> None:
    """不指定 version 時，應取版號最大的（v2）。"""
    guide = load_stage_guide("test_stage", base_dir=tmp_base_dir)
    assert guide.get("version") == "v2", "應取 v2 而非 v1"
    assert guide["goal"] == "測試版本挑選（v2）"


def test_explicit_version_v1_loads_v1(tmp_base_dir: Path) -> None:
    """指定 version='v1' 時應載入 v1。"""
    guide = load_stage_guide("test_stage", version="v1", base_dir=tmp_base_dir)
    assert guide.get("version") == "v1"


def test_explicit_version_not_found_raises(tmp_base_dir: Path) -> None:
    """指定不存在的版本 → StageGuideNotFoundError（fail-closed）。"""
    with pytest.raises(StageGuideNotFoundError):
        load_stage_guide("test_stage", version="v99", base_dir=tmp_base_dir)


# ─────────────────────────────────────────────────────────────────────────────
# 測試 4：load 不存在的 stage → StageGuideNotFoundError
# ─────────────────────────────────────────────────────────────────────────────

def test_load_nonexistent_stage_raises() -> None:
    """查無此 stage → StageGuideNotFoundError，不回 None 或空物件。"""
    with pytest.raises(StageGuideNotFoundError):
        load_stage_guide("nonexistent_stage", base_dir=_REAL_BASE_DIR)


# ─────────────────────────────────────────────────────────────────────────────
# 測試 5：CLI --stage nonexist → exit 2 且 stderr 有說明
# ─────────────────────────────────────────────────────────────────────────────

def test_cli_nonexist_stage_exits_2() -> None:
    """CLI 查無此 stage → exit code 2。"""
    script = _REPO_ROOT / "src" / "jarvis" / "scripts" / "stage_guide.py"
    result = subprocess.run(
        [sys.executable, str(script), "--stage", "nonexist"],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert result.returncode == 2, f"期望 exit 2，實際：{result.returncode}"


def test_cli_nonexist_stage_stderr_has_explanation() -> None:
    """CLI 查無此 stage → stderr 含查無說明文字。"""
    script = _REPO_ROOT / "src" / "jarvis" / "scripts" / "stage_guide.py"
    result = subprocess.run(
        [sys.executable, str(script), "--stage", "nonexist"],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert result.stderr.strip(), "stderr 不應為空"
    # 有包含 nonexist 或 StageGuideNotFoundError 或「查無」等相關說明
    stderr_lower = result.stderr.lower()
    assert any(
        kw in result.stderr
        for kw in ("nonexist", "StageGuideNotFoundError", "查無", "找不到", "not found")
    ), f"stderr 未包含有用的說明：{result.stderr!r}"


def test_cli_valid_stage_stdout_is_valid_json() -> None:
    """CLI 查到 intent_open → stdout 為合法 JSON 且含 stageId。"""
    script = _REPO_ROOT / "src" / "jarvis" / "scripts" / "stage_guide.py"
    result = subprocess.run(
        [sys.executable, str(script), "--stage", "intent_open"],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert result.returncode == 0, f"期望 exit 0，實際：{result.returncode}\nstderr: {result.stderr}"
    guide = json.loads(result.stdout)
    assert guide["stageId"] == "intent_open"


def test_cli_with_version_flag() -> None:
    """CLI 指定 --version v1 → 載入 v1 並輸出 JSON。"""
    script = _REPO_ROOT / "src" / "jarvis" / "scripts" / "stage_guide.py"
    result = subprocess.run(
        [sys.executable, str(script), "--stage", "intent_open", "--version", "v1"],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert result.returncode == 0, f"期望 exit 0，實際：{result.returncode}\nstderr: {result.stderr}"
    guide = json.loads(result.stdout)
    assert guide["stageId"] == "intent_open"
