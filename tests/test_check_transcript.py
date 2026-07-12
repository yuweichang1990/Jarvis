"""C-09 逐字稿程式化檢查器測試。

測試策略：
- 違規 fixture 恰 2 條（turn 2 → R1，turn 4 → R3）
- 乾淨 fixture 0 條
- 結構壞 → StructureError
- R1 邊界（3 個不違規、4 個違規）
- R4 未知圖 id

所有 catalog 相關測試一律用 tests/fixtures/checker/catalog-mini.json，
不依賴 assets/catalog.json（平行開發隔離）。
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

# check_transcript 由 conftest.py 注入的 scripts/ 路徑匯入
import check_transcript as ct

# ────────────────────────── fixtures ──────────────────────────

FIXTURES = Path(__file__).parent / "fixtures"
TRANSCRIPTS = FIXTURES / "transcripts"
CHECKER = FIXTURES / "checker"


@pytest.fixture
def mini_catalog_path() -> Path:
    """迷你圖目錄的路徑。"""
    return CHECKER / "catalog-mini.json"


@pytest.fixture
def mini_catalog(mini_catalog_path: Path) -> list[dict]:
    """載入並驗證迷你圖目錄。"""
    from lib.schema import validate
    data = json.loads(mini_catalog_path.read_text(encoding="utf-8"))
    return validate(data, "catalog")


@pytest.fixture
def name_to_id(mini_catalog: list[dict]) -> dict[str, str]:
    """由迷你 catalog 建立的 name/id → catalog_id 對照表。"""
    return ct.build_catalog_index(mini_catalog)


# ──────────────────── 整合測試：violating fixture ────────────────────

def test_violating_has_exactly_2_violations(mini_catalog_path: Path) -> None:
    """transcript-violating.json 應有恰好 2 條違規。"""
    data = json.loads((TRANSCRIPTS / "transcript-violating.json").read_text(encoding="utf-8"))
    turns = ct.validate_structure(data)
    catalog = json.loads(mini_catalog_path.read_text(encoding="utf-8"))
    from lib.schema import validate
    catalog = validate(catalog, "catalog")
    violations = ct.check_transcript(turns, catalog)
    assert len(violations) == 2, f"期望 2 條違規，實際：{violations}"


def test_violating_violation_rules_and_turns(mini_catalog_path: Path) -> None:
    """violating fixture 的兩條違規 rule 與 turn 必須正確（turn 2 → R1，turn 4 → R3）。"""
    data = json.loads((TRANSCRIPTS / "transcript-violating.json").read_text(encoding="utf-8"))
    turns = ct.validate_structure(data)
    from lib.schema import validate
    catalog = validate(json.loads(mini_catalog_path.read_text(encoding="utf-8")), "catalog")
    violations = ct.check_transcript(turns, catalog)

    by_rule = {v["rule"]: v for v in violations}
    assert "R1" in by_rule, f"缺少 R1 違規，實際：{violations}"
    assert "R3" in by_rule, f"缺少 R3 違規，實際：{violations}"
    assert by_rule["R1"]["turn"] == 2, f"R1 應在第 2 輪，實際：{by_rule['R1']}"
    assert by_rule["R3"]["turn"] == 4, f"R3 應在第 4 輪，實際：{by_rule['R3']}"
    # 違規物件必須含 detail 字串
    assert isinstance(by_rule["R1"].get("detail"), str)
    assert isinstance(by_rule["R3"].get("detail"), str)


# ──────────────────── 整合測試：clean fixture ────────────────────

def test_clean_has_0_violations(mini_catalog_path: Path) -> None:
    """transcript-clean.json 應有 0 條違規。"""
    data = json.loads((TRANSCRIPTS / "transcript-clean.json").read_text(encoding="utf-8"))
    turns = ct.validate_structure(data)
    from lib.schema import validate
    catalog = validate(json.loads(mini_catalog_path.read_text(encoding="utf-8")), "catalog")
    violations = ct.check_transcript(turns, catalog)
    assert violations == [], f"期望 0 違規，實際：{violations}"


# ──────────────────── 整合測試：R4 未知 id ────────────────────

def test_r4_unknown_diagrams_emitted_id(mini_catalog: list[dict]) -> None:
    """diagrams_emitted 含未知 id → R4 違規。"""
    turns = [
        {
            "turn": 1,
            "user": "哈囉",
            "assistant": "你好，請問你想做什麼？",
            "diagrams_emitted": ["nonexistent-chart"],
        }
    ]
    violations = ct.check_transcript(turns, mini_catalog)
    r4_violations = [v for v in violations if v["rule"] == "R4"]
    assert len(r4_violations) == 1, f"期望 1 條 R4 違規，實際：{violations}"
    assert r4_violations[0]["turn"] == 1


# ──────────────────── 空逐字稿 ────────────────────

def test_empty_transcript_returns_empty_list(mini_catalog: list[dict]) -> None:
    """空逐字稿（0 輪）→ 回傳空違規清單，不得因 R5 取最後一輪而炸 IndexError。"""
    assert ct.check_transcript([], mini_catalog) == []


# ──────────────────── 結構驗證 ────────────────────

def test_structure_missing_assistant_key_raises() -> None:
    """缺少 assistant 鍵應 raise StructureError（fail-closed）。"""
    malformed = [
        {
            "turn": 1,
            "user": "哈囉",
            # assistant 鍵故意缺失
            "diagrams_emitted": [],
        }
    ]
    with pytest.raises(ct.StructureError, match="assistant"):
        ct.validate_structure(malformed)


def test_structure_non_consecutive_turn_raises() -> None:
    """turn 不連續應 raise StructureError。"""
    bad = [
        {"turn": 1, "user": "a", "assistant": "b？", "diagrams_emitted": []},
        {"turn": 3, "user": "c", "assistant": "d？", "diagrams_emitted": []},  # 跳號
    ]
    with pytest.raises(ct.StructureError, match="turn"):
        ct.validate_structure(bad)


def test_structure_not_array_raises() -> None:
    """逐字稿不是陣列應 raise StructureError。"""
    with pytest.raises(ct.StructureError):
        ct.validate_structure({"turn": 1})  # 物件不是陣列


# ──────────────────── R1 邊界測試 ────────────────────

def test_r1_boundary_exactly_3_names_not_a_violation(name_to_id: dict[str, str]) -> None:
    """恰好 3 個不同圖名：不觸發 R1。"""
    # 橋接圖、使用者旅程圖、資料關係圖 = 3 個，不超過 3
    text = "我們可以考慮橋接圖、使用者旅程圖，或是資料關係圖，看哪個最合適。"
    assert ct.check_r1(text, name_to_id) is False, "3 個圖名不應違規"


def test_r1_boundary_exactly_4_names_is_violation(name_to_id: dict[str, str]) -> None:
    """恰好 4 個不同圖名：觸發 R1。"""
    # 橋接圖、使用者旅程圖、資料關係圖、使用案例圖 = 4 個，超過 3
    text = "選項有橋接圖、使用者旅程圖、資料關係圖，以及使用案例圖。"
    assert ct.check_r1(text, name_to_id) is True, "4 個圖名應違規"


def test_r1_code_fence_excluded(name_to_id: dict[str, str]) -> None:
    """程式碼圍欄內的圖名不計入 R1 統計。"""
    # 圍欄外 1 個，圍欄內 4 個 → 圍欄外只有 1 個，不違規
    text = (
        "我建議用橋接圖來呈現流程。\n"
        "```\n"
        "橋接圖、使用者旅程圖、資料關係圖、使用案例圖\n"
        "```\n"
        "以上是示意。"
    )
    assert ct.check_r1(text, name_to_id) is False, "圍欄內圖名不應計入"


def test_r1_ascii_id_no_substring_false_positive(name_to_id: dict[str, str]) -> None:
    """英文 id 不可因子字串誤命中而觸發 R1。

    catalog 中 'er'（資料關係圖）是兩字母短 id。若文字只包含
    3 個中文圖名加英文詞彙 'user'（內含 'er'），不應被誤計為 4 個圖，
    因此 R1 不應違規。
    """
    # 橋接圖 + 使用者旅程圖 + 影響地圖 = 3 個，'user' 含子字串 'er' 不算圖名
    text = "我們可用橋接圖、使用者旅程圖、影響地圖來呈現。The user story is important."
    assert ct.check_r1(text, name_to_id) is False, (
        "'er' 子字串誤命中 'user' 導致 R1 誤判違規"
    )


# ──────────────────── R2 純函式測試 ────────────────────

def test_r2_detects_select_pattern() -> None:
    """含「請選一張圖」類樣式應被 R2 偵測。"""
    assert ct.check_r2("請你選一張圖吧。") is True


def test_r2_detects_which_diagram_pattern() -> None:
    """含「你要哪張圖」類樣式應被 R2 偵測。"""
    assert ct.check_r2("你要哪一張圖呢？") is True


def test_r2_clean_text_not_flagged() -> None:
    """正常白話問句不應觸發 R2。"""
    assert ct.check_r2("你覺得這個流程有沒有什麼遺漏的地方？") is False


# ──────────────────── R3 純函式測試 ────────────────────
# R3 放寬（2026-07-04 易用性修正）：從「非最後一輪恰一問」改為「任一輪至多一問」，
# 對齊 spec 8.4「每輪單一問」的上限語意；使用者明講「別問了」→ 該輪純交付（0 問）合法。

def test_r3_single_question_mark_ok() -> None:
    """剛好 1 個問號 → 不違規（任一輪皆同一規則）。"""
    assert ct.check_r3("你預期的使用者是哪些人？") is False


def test_r3_zero_question_marks_ok() -> None:
    """0 個問號 → 不違規（使用者明講別問了時，該輪純交付合法）。"""
    assert ct.check_r3("好的，我了解了。") is False


def test_r3_two_question_marks_violation() -> None:
    """2 個問號 → 違規（上限邊界：問號數 ≥ 2 即違規）。"""
    assert ct.check_r3("你要哪種？什麼時候用？") is True


def test_r3_three_question_marks_violation() -> None:
    """3 個問號 → 違規。"""
    assert ct.check_r3("你要哪種？什麼時候用？有沒有例外？") is True


def test_r3_mixed_fullwidth_halfwidth_counted_together() -> None:
    """全形＋半形問號合計 ≥ 2 → 違規（兩種問號都要算）。"""
    assert ct.check_r3("Why not? 為什麼不行？") is True


def test_r3_code_fence_excluded() -> None:
    """圍欄內的問號不計入 R3。"""
    text = (
        "我來整理一下你的需求。\n"
        "```\n"
        "你要哪種？什麼時候用？有沒有例外？\n"
        "```\n"
        "請問還有其他需求嗎？"
    )
    # 圍欄外只有 1 個問號 → 不違規
    assert ct.check_r3(text) is False


# ──────────────────── R5 純函式測試 ────────────────────
# R5 收場峰終重排（2026-07-12，docs/decisions/2026-07-12-closing-peak-end-reorder.md）：
# 最後一輪若同時認得出「成果」區塊與「缺口／還缺」區塊，缺口清單不得是全文最後
# 一段內容；認不出收場標記（短對話）一律放行，避免誤報。

_COMPLIANT_CLOSING = (
    "這場的成果：\n"
    "- 畫出了開場橋接圖\n"
    "- 釐清了主要使用者是社區住戶\n"
    "還缺：\n"
    "- 歸還提醒怎麼發還沒談\n"
    "- 押金機制待釐清\n"
    "今天這張總覽把骨架釘住了——下次回來，十分鐘把資料怎麼流畫出來。"
)

_DEFICIT_LAST_CLOSING = (
    "這場的成果：\n"
    "- 畫出了開場橋接圖\n"
    "- 釐清了主要使用者是社區住戶\n"
    "還缺：\n"
    "- 歸還提醒怎麼發還沒談\n"
    "- 押金機制待釐清"
)


def test_r5_compliant_closing_passes() -> None:
    """合規收場（成果 → 缺口 → 成就＋下一步鉤子收尾）→ 不違規。"""
    assert ct.check_r5(_COMPLIANT_CLOSING) is False


def test_r5_deficit_last_is_violation() -> None:
    """缺口清單是全文最後一段內容 → 違規。"""
    assert ct.check_r5(_DEFICIT_LAST_CLOSING) is True


def test_r5_inline_deficit_as_last_line_is_violation() -> None:
    """缺口用一行行內寫法收尾（沒有清單符號）→ 一樣違規。"""
    text = (
        "這場的成果：畫出了開場橋接圖，也釐清了主要使用者。\n"
        "還缺：歸還提醒與押金機制。"
    )
    assert ct.check_r5(text) is True


def test_r5_no_closing_markers_passes() -> None:
    """短對話沒有收場標記 → 寬鬆放行（不誤報）。"""
    assert ct.check_r5("好的，你想做一個工具共享平台。請問主要的使用者是哪些人？") is False


def test_r5_hook_mentioning_deficit_word_passes() -> None:
    """鉤子句自然提到缺口詞（「把還缺的…畫出來」）→ 合規放行，不誤報。

    決策要求鉤子落在本場自然浮現的方向，最自然的方向就是頭號缺口——
    這種措辭極常見，缺口詞落在句中不得被當成「結束在缺口上」。
    """
    text = (
        "這場的成果：\n"
        "- 畫出了開場橋接圖\n"
        "還缺：\n"
        "- 歸還提醒怎麼發還沒談\n"
        "今天這張總覽把骨架釘住了——下次回來，十分鐘把還缺的歸還提醒流程畫出來。"
    )
    assert ct.check_r5(text) is False


def test_r5_hook_mentioning_gap_word_passes() -> None:
    """鉤子句提到「缺口」（「把最大的缺口補掉」）→ 合規放行，不誤報。"""
    text = (
        "這場的成果：\n"
        "- 畫出了開場橋接圖\n"
        "還缺：\n"
        "- 押金機制待釐清\n"
        "今天骨架釘住了——下次回來，十分鐘把最大的缺口補掉。"
    )
    assert ct.check_r5(text) is False


def test_r5_single_paragraph_closing_passes() -> None:
    """單一段落收場（成果→缺→鉤子同一行）：最後收在成就與鉤子 → 合規放行。"""
    text = (
        "這場的成果：畫出了開場橋接圖，也釐清了主要使用者。"
        "還缺押金機制沒談。今天這張圖把骨架釘住了——下次回來，十分鐘把資料流畫出來。"
    )
    assert ct.check_r5(text) is False


def test_r5_bold_hook_line_passes() -> None:
    """鉤子句用粗體 **…** 收尾：不得被清單樣式吞掉 → 合規放行。"""
    text = (
        "這場的成果：\n"
        "- 畫出了開場橋接圖\n"
        "還缺：\n"
        "- 押金機制待釐清\n"
        "**今天這張總覽把骨架釘住了——下次回來，十分鐘把資料流畫出來。**"
    )
    assert ct.check_r5(text) is False


def test_r5_deficit_statement_last_line_still_violation() -> None:
    """最後一行是缺口陳述句（行首點名缺口、其後沒接新句）→ 仍是違規。"""
    text = (
        "這場的成果：畫出了開場橋接圖。\n"
        "還缺押金機制與歸還提醒沒談。"
    )
    assert ct.check_r5(text) is True


def test_r5_only_deficit_marker_passes() -> None:
    """只認得出缺口、認不出成果區塊 → 放行（標記不齊全不判）。"""
    assert ct.check_r5("還缺押金機制沒談。") is False


def test_r5_only_checks_final_turn(mini_catalog: list[dict]) -> None:
    """R5 只看最後一輪：中間輪缺口收尾不觸發，最後一輪違規才報。"""
    turns = [
        {
            "turn": 1,
            "user": "先小結一下",
            "assistant": _DEFICIT_LAST_CLOSING,  # 非最後一輪，不觸發 R5
            "diagrams_emitted": [],
        },
        {
            "turn": 2,
            "user": "收尾吧",
            "assistant": _COMPLIANT_CLOSING,
            "diagrams_emitted": [],
        },
    ]
    violations = ct.check_transcript(turns, mini_catalog)
    assert [v for v in violations if v["rule"] == "R5"] == [], (
        f"非最後一輪不應觸發 R5，實際：{violations}"
    )


def test_r5_final_turn_violation_reported(mini_catalog: list[dict]) -> None:
    """最後一輪缺口收尾 → 產生一條 R5 違規，turn 與 detail 正確。"""
    turns = [
        {
            "turn": 1,
            "user": "開始吧",
            "assistant": "你想做工具共享平台。請問主要的使用者是哪些人？",
            "diagrams_emitted": [],
        },
        {
            "turn": 2,
            "user": "收尾吧",
            "assistant": _DEFICIT_LAST_CLOSING,
            "diagrams_emitted": [],
        },
    ]
    violations = ct.check_transcript(turns, mini_catalog)
    r5 = [v for v in violations if v["rule"] == "R5"]
    assert len(r5) == 1, f"期望 1 條 R5 違規，實際：{violations}"
    assert r5[0]["turn"] == 2
    assert isinstance(r5[0].get("detail"), str) and r5[0]["detail"]


# ──────────────────── R4 純函式測試 ────────────────────

def test_r4_known_ids_pass(mini_catalog: list[dict]) -> None:
    """已知 id 不產生違規。"""
    catalog_ids = {e["id"] for e in mini_catalog}
    unknown = ct.check_r4(["bridge", "journey"], catalog_ids)
    assert unknown == []


def test_r4_unknown_id_returned(mini_catalog: list[dict]) -> None:
    """未知 id 要被回傳。"""
    catalog_ids = {e["id"] for e in mini_catalog}
    unknown = ct.check_r4(["bridge", "nonexistent"], catalog_ids)
    assert "nonexistent" in unknown
