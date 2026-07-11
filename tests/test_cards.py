"""tests/test_cards.py — C-11 三類卡片沉澱（TDD）。

驗收情境（照 PLAN.md C-11）：
  - unresolvedFields 卡 → intent.md 出現「待釐清」字樣與欄位名
  - 價值卡缺 status → 整筆 update 拒絕且未落盤（fail-closed）
  - 三類卡各入對的區塊（## 意圖卡 / ## 流程卡 / ## 價值假設卡）
  - contradictions 渲染與（已解）標記
  - 重跑冪等
  - 同步測試：card.schema.json 與 session.schema.json $defs.card 的 properties/required 一致

2026-07-04 易用性修正（快贏 C）新增情境：
  - 防呆：既有 intent.md 敘事段非空時，update 帶 cards/contradictions 卻沒帶
    intent_md → 整筆拒絕（fail-closed），不得默默清空敘事段
  - contradictions 單獨帶（沒有 cards）也要渲染矛盾區塊
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
from dossier import DossierWriteError, write_dossier
from lib.schema import SchemaValidationError, validate

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SCHEMA_DIR = Path(__file__).resolve().parent.parent / "assets" / "schemas"


# ---------------------------------------------------------------------------
# 0. 同步測試：card.schema.json 與 session.schema.json $defs.card 語意一致
# ---------------------------------------------------------------------------

class TestSchemaSync:
    def test_card_schema_properties_match_session_defs(self):
        """card.schema.json 的 properties/required 與 session.schema.json $defs.card 完全一致。

        防止兩處定義漂移：只要任一邊新增或刪除欄位，這條測試就會轉紅。
        """
        card_schema = json.loads(
            (SCHEMA_DIR / "card.schema.json").read_text(encoding="utf-8")
        )
        session_schema = json.loads(
            (SCHEMA_DIR / "session.schema.json").read_text(encoding="utf-8")
        )
        session_card_def = session_schema["$defs"]["card"]

        # properties 鍵集合必須完全一致
        assert set(card_schema["properties"].keys()) == set(session_card_def["properties"].keys()), (
            "card.schema.json 的 properties 與 session.schema.json $defs.card 不一致；"
            f"card: {sorted(card_schema['properties'].keys())}，"
            f"session.$defs.card: {sorted(session_card_def['properties'].keys())}"
        )

        # required 集合必須完全一致
        assert set(card_schema.get("required", [])) == set(session_card_def.get("required", [])), (
            "card.schema.json 的 required 與 session.schema.json $defs.card 不一致；"
            f"card.required: {sorted(card_schema.get('required', []))}，"
            f"session.$defs.card.required: {sorted(session_card_def.get('required', []))}"
        )


# ---------------------------------------------------------------------------
# 1. 卡片 schema 驗證（validate("card") 函式）
# ---------------------------------------------------------------------------

class TestCardSchemaValidation:
    def test_valid_intent_card_passes(self):
        """合法的意圖卡通過驗證，回傳 deep-copy。"""
        card = {"type": "intent", "title": "解決工具閒置"}
        result = validate(card, "card")
        assert result == card
        assert result is not card, "validate() 應回傳 deep-copy，不改原件"

    def test_valid_flow_card_passes(self):
        """合法的流程卡（含 body）通過驗證。"""
        card = {"type": "flow", "title": "借用流程", "body": "搜尋→預約→取用→歸還"}
        result = validate(card, "card")
        assert result["title"] == "借用流程"
        assert result["body"] == "搜尋→預約→取用→歸還"

    def test_valid_value_card_assumption_passes(self):
        """合法的價值假設卡（status=assumption）通過驗證。"""
        card = {"type": "value", "title": "鄰里互信假設", "status": "assumption"}
        result = validate(card, "card")
        assert result["status"] == "assumption"

    def test_valid_value_card_validated_passes(self):
        """合法的已驗證價值卡（status=validated）通過驗證。"""
        card = {"type": "value", "title": "付費假設", "status": "validated"}
        result = validate(card, "card")
        assert result["status"] == "validated"

    def test_value_card_missing_status_fails(self):
        """價值卡缺 status → SchemaValidationError（絕不腦補預設）。"""
        card = {"type": "value", "title": "缺狀態的價值卡"}
        with pytest.raises(SchemaValidationError):
            validate(card, "card")

    def test_unknown_type_fails(self):
        """type 非法值 → SchemaValidationError。"""
        card = {"type": "unknown_type", "title": "測試卡"}
        with pytest.raises(SchemaValidationError):
            validate(card, "card")

    def test_missing_title_fails(self):
        """缺 title → SchemaValidationError。"""
        card = {"type": "intent"}
        with pytest.raises(SchemaValidationError):
            validate(card, "card")

    def test_empty_title_fails(self):
        """title 為空字串 → SchemaValidationError（minLength: 1）。"""
        card = {"type": "intent", "title": ""}
        with pytest.raises(SchemaValidationError):
            validate(card, "card")

    def test_additional_properties_fails(self):
        """額外欄位 → SchemaValidationError（additionalProperties: false）。"""
        card = {"type": "intent", "title": "測試卡", "extra_field": "不應存在"}
        with pytest.raises(SchemaValidationError):
            validate(card, "card")

    def test_card_with_unresolved_fields_passes(self):
        """含 unresolvedFields 陣列的卡片通過驗證。"""
        card = {
            "type": "intent",
            "title": "受眾分析",
            "unresolvedFields": ["年齡層", "地理範圍"],
        }
        result = validate(card, "card")
        assert result["unresolvedFields"] == ["年齡層", "地理範圍"]

    def test_value_card_accepts_how_to_verify(self):
        """FR-34：價值卡接受選填 howToVerify（一句白話的最小檢驗方式）。"""
        card = {
            "type": "value",
            "title": "看得到花費就會省錢",
            "status": "assumption",
            "howToVerify": "先問太太上次想省錢時缺的是不是『看到數字』",
        }
        result = validate(card, "card")
        assert result["howToVerify"] == "先問太太上次想省錢時缺的是不是『看到數字』"

    def test_flow_card_accepts_done_looks_like(self):
        """FR-35：承載能力塊的流程卡接受選填 doneLooksLike（一行白話的驗收錨點）。"""
        card = {
            "type": "flow",
            "title": "三秒記完一筆",
            "doneLooksLike": "超市結完帳，走到停車場之前記完",
        }
        result = validate(card, "card")
        assert result["doneLooksLike"] == "超市結完帳，走到停車場之前記完"

    def test_old_card_without_new_fields_still_passes(self):
        """向後相容：不帶 howToVerify／doneLooksLike 的舊卡片照樣通過新 card schema。"""
        card = {"type": "value", "title": "舊卡片", "status": "validated"}
        assert validate(card, "card") == card


# ---------------------------------------------------------------------------
# 2. unresolvedFields → intent.md 出現「待釐清」字樣與欄位名
# ---------------------------------------------------------------------------

class TestUnresolvedFieldsRendering:
    def test_unresolved_fields_appear_in_intent_md(self, tmp_path):
        """含 unresolvedFields 的卡片落盤後，intent.md 含「待釐清」字樣與所有欄位名。"""
        update = {
            "intent_md": "## 意圖概述\n\n工具共享應用程式。",
            "cards": [
                {
                    "type": "intent",
                    "title": "目標使用者",
                    "body": "社區居民",
                    "unresolvedFields": ["年齡層", "地理範圍"],
                }
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "待釐清" in content, "intent.md 應含「待釐清」字樣"
        assert "年齡層" in content, "intent.md 應含欄位名「年齡層」"
        assert "地理範圍" in content, "intent.md 應含欄位名「地理範圍」"

    def test_multiple_unresolved_fields_all_appear(self, tmp_path):
        """多個 unresolvedFields 欄位都出現在 intent.md。"""
        update = {
            "cards": [
                {
                    "type": "flow",
                    "title": "歸還流程",
                    "unresolvedFields": ["逾期如何處理", "信評機制", "押金"],
                }
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "逾期如何處理" in content
        assert "信評機制" in content
        assert "押金" in content


# ---------------------------------------------------------------------------
# 3. 價值卡缺 status → 整筆 update 拒絕，未落盤（fail-closed）
# ---------------------------------------------------------------------------

class TestValueCardMissingStatus:
    def test_value_card_missing_status_rejects_entire_update(self, tmp_path):
        """價值卡缺 status → 整筆 update 被拒，intent.md 不寫入（fail-closed）。"""
        update = {
            "intent_md": "## 意圖說明",
            "cards": [
                {"type": "value", "title": "缺少狀態的價值卡"},  # status 刻意缺失
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update)

        assert not (dossier_dir / "intent.md").exists(), (
            "驗證失敗時 intent.md 不應被寫入（整筆拒絕，fail-closed）"
        )

    def test_invalid_card_type_rejects_entire_update(self, tmp_path):
        """非法的 card type → 整筆拒絕，不寫任何檔案。"""
        update = {
            "intent_md": "## 測試",
            "cards": [
                {"type": "invalid_type", "title": "測試卡"},
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update)

        assert not (dossier_dir / "intent.md").exists(), "驗證失敗時不應寫入任何檔案"


# ---------------------------------------------------------------------------
# 4. 三類卡片各入對的區塊
# ---------------------------------------------------------------------------

class TestCardSections:
    def test_intent_card_in_correct_section(self, tmp_path):
        """意圖卡出現在「## 意圖卡」區塊，不跑到其他區塊。"""
        update = {
            "cards": [
                {"type": "intent", "title": "解決工具閒置", "body": "讓鄰居共享工具"},
            ]
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        intent_pos = content.find("## 意圖卡")
        flow_pos = content.find("## 流程卡")
        assert intent_pos >= 0, "intent.md 應有「## 意圖卡」區塊"
        assert flow_pos > intent_pos, "「## 流程卡」應在「## 意圖卡」之後"
        # 卡片標題應出現在「## 意圖卡」與「## 流程卡」之間
        between = content[intent_pos:flow_pos]
        assert "解決工具閒置" in between, "意圖卡應出現在「## 意圖卡」區塊內"
        # 不應出現在流程卡區塊後面
        after_flow = content[flow_pos:]
        assert "解決工具閒置" not in after_flow, "意圖卡不應出現在「## 流程卡」區塊後"

    def test_flow_card_in_correct_section(self, tmp_path):
        """流程卡出現在「## 流程卡」區塊，不跑到意圖卡或價值假設卡區塊。"""
        update = {
            "cards": [
                {"type": "flow", "title": "借用流程", "body": "搜尋→預約→取用→歸還"},
            ]
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        flow_pos = content.find("## 流程卡")
        value_pos = content.find("## 價值假設卡")
        assert flow_pos >= 0, "intent.md 應有「## 流程卡」區塊"
        assert value_pos > flow_pos, "「## 價值假設卡」應在「## 流程卡」之後"
        between = content[flow_pos:value_pos]
        assert "借用流程" in between, "流程卡應出現在「## 流程卡」區塊內"

    def test_value_card_in_correct_section_with_status(self, tmp_path):
        """價值卡出現在「## 價值假設卡」區塊，且有狀態標記「假設」。"""
        update = {
            "cards": [
                {"type": "value", "title": "鄰里互信假設", "status": "assumption"},
            ]
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        value_pos = content.find("## 價值假設卡")
        assert value_pos >= 0, "intent.md 應有「## 價值假設卡」區塊"
        after_value = content[value_pos:]
        assert "鄰里互信假設" in after_value, "價值卡標題應在「## 價值假設卡」區塊下"
        assert "假設" in after_value, "assumption 狀態應顯示為「假設」"

    def test_value_card_validated_shows_correct_label(self, tmp_path):
        """已驗證的價值卡顯示「已驗證」狀態標記。"""
        update = {
            "cards": [
                {"type": "value", "title": "付費假設", "status": "validated"},
            ]
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "已驗證" in content, "validated 狀態應顯示為「已驗證」"

    def test_all_three_section_headers_always_present(self, tmp_path):
        """只要 cards 欄位存在，三個固定區塊標題都出現（即使某類別無卡）。"""
        update = {
            "cards": [
                {"type": "intent", "title": "唯一一張意圖卡"},
                # 沒有 flow 卡和 value 卡
            ]
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "## 意圖卡" in content, "應有「## 意圖卡」區塊"
        assert "## 流程卡" in content, "應有「## 流程卡」區塊（即使無流程卡）"
        assert "## 價值假設卡" in content, "應有「## 價值假設卡」區塊（即使無價值卡）"

    def test_three_card_types_all_in_correct_sections(self, tmp_path):
        """三類卡片同時存在時，各自落在對應區塊內。"""
        update = {
            "intent_md": "## 意圖概述\n\n工具共享。",
            "cards": [
                {"type": "intent", "title": "工具共享意圖"},
                {"type": "flow", "title": "借還流程"},
                {"type": "value", "title": "互信假設", "status": "assumption"},
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        intent_pos = content.find("## 意圖卡")
        flow_pos = content.find("## 流程卡")
        value_pos = content.find("## 價值假設卡")

        assert intent_pos < flow_pos < value_pos, "三個區塊應依序出現"

        assert "工具共享意圖" in content[intent_pos:flow_pos]
        assert "借還流程" in content[flow_pos:value_pos]
        assert "互信假設" in content[value_pos:]


# ---------------------------------------------------------------------------
# 5. Contradictions 渲染與（已解）標記
# ---------------------------------------------------------------------------

class TestContradictionsRendering:
    def test_contradictions_section_appears_in_intent_md(self, tmp_path):
        """提供 contradictions 時，intent.md 出現「## 矛盾（點名紀錄）」區塊。"""
        update = {
            "cards": [],
            "contradictions": [
                {"description": "主打鄰里互信 vs. 陌生人也能借", "resolved": False},
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "## 矛盾（點名紀錄）" in content, "應有矛盾點名區塊"
        assert "主打鄰里互信 vs. 陌生人也能借" in content, "矛盾描述應出現在內容中"

    def test_resolved_contradiction_marked_with_resolved(self, tmp_path):
        """resolved=True 的矛盾標示「（已解）」；resolved=False 的不標。"""
        update = {
            "cards": [],
            "contradictions": [
                {"description": "技術選型矛盾", "resolved": True},
                {"description": "商業模式矛盾", "resolved": False},
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "技術選型矛盾（已解）" in content, "已解決的矛盾應標示「（已解）」"
        assert "商業模式矛盾（已解）" not in content, "未解決的矛盾不應標示「（已解）」"
        assert "商業模式矛盾" in content, "未解決的矛盾描述本身應存在"

    def test_no_contradictions_section_without_contradictions_key(self, tmp_path):
        """未提供 contradictions 鍵時，intent.md 不出現矛盾區塊。"""
        update = {
            "cards": [
                {"type": "intent", "title": "工具共享"},
            ],
            # 刻意不提供 "contradictions" 鍵
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "## 矛盾" not in content, "沒有 contradictions 時不應出現矛盾區塊"

    def test_contradiction_with_axis(self, tmp_path):
        """含合法 axis 的矛盾通過驗證並落盤。"""
        update = {
            "cards": [],
            "contradictions": [
                {
                    "description": "商業價值假設矛盾",
                    "resolved": False,
                    "axis": "businessValue",
                },
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "商業價值假設矛盾" in content

    def test_contradiction_missing_description_rejected(self, tmp_path):
        """矛盾缺 description → 整筆拒絕，不落盤。"""
        update = {
            "cards": [],
            "contradictions": [
                {"resolved": False},  # 缺 description
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update)

        assert not dossier_dir.exists() or not (dossier_dir / "intent.md").exists(), \
            "驗證失敗時不應寫入任何檔案"

    def test_contradiction_invalid_axis_rejected(self, tmp_path):
        """矛盾的 axis 非法值 → 整筆拒絕。"""
        update = {
            "cards": [],
            "contradictions": [
                {"description": "矛盾描述", "resolved": False, "axis": "invalidAxis"},
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update)

    def test_contradiction_missing_resolved_rejected(self, tmp_path):
        """矛盾缺 resolved → 整筆拒絕。"""
        update = {
            "cards": [],
            "contradictions": [
                {"description": "只有描述沒有 resolved"},  # 缺 resolved
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update)

    def test_contradiction_extra_field_rejected(self, tmp_path):
        """矛盾含未知欄位 → 整筆拒絕（additionalProperties=false 精神）。"""
        update = {
            "cards": [],
            "contradictions": [
                {"description": "矛盾", "resolved": False, "unknownField": "evil"},
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update)


# ---------------------------------------------------------------------------
# 6. 冪等測試
# ---------------------------------------------------------------------------

class TestIdempotency:
    def test_rerun_with_cards_produces_same_files(self, tmp_path):
        """重跑相同的含卡片 update，所有檔案內容位元完全相同（冪等）。"""
        update = {
            "intent_md": "## 意圖概述\n\n工具共享應用程式。",
            "cards": [
                {"type": "intent", "title": "工具共享意圖", "body": "鄰里工具共享"},
                {
                    "type": "flow",
                    "title": "借還流程",
                    "unresolvedFields": ["逾期費用", "押金機制"],
                },
                {"type": "value", "title": "互信假設", "status": "assumption"},
            ],
            "contradictions": [
                {"description": "鄰里互信 vs 陌生人開放", "resolved": False},
                {"description": "免費服務 vs 永續營收", "resolved": True},
            ],
        }
        dossier_dir = tmp_path / "dossier"

        # 第一次寫入
        write_dossier(dossier_dir, update)
        files_before: dict[str, bytes] = {
            f.relative_to(dossier_dir).as_posix(): f.read_bytes()
            for f in sorted(dossier_dir.rglob("*"))
            if f.is_file()
        }

        # 重跑相同 update
        write_dossier(dossier_dir, update)
        files_after: dict[str, bytes] = {
            f.relative_to(dossier_dir).as_posix(): f.read_bytes()
            for f in sorted(dossier_dir.rglob("*"))
            if f.is_file()
        }

        assert files_before.keys() == files_after.keys(), "重跑後不應新增或刪除檔案"
        for path, content_before in files_before.items():
            assert content_before == files_after[path], (
                f"{path} 在重跑後內容改變（應冪等）"
            )


# ---------------------------------------------------------------------------
# 6b. 防呆：帶 cards/contradictions 卻沒帶 intent_md，不得默默清空敘事段
#     （2026-07-04 易用性測試踩中：update 帶 cards 沒帶 intent_md 時，
#       重生的 intent.md 敘事段變空——資料默默消失）
# ---------------------------------------------------------------------------

class TestIntentNarrativeWipeGuard:
    def _first_update(self) -> dict:
        """第一筆 update：敘事段＋一張意圖卡（建立「有敘事的既有卷宗」）。"""
        return {
            "intent_md": "## 意圖概述\n\n工具共享應用程式，服務公寓社區居民。",
            "cards": [{"type": "intent", "title": "工具共享意圖"}],
        }

    def test_cards_without_intent_md_rejected_when_narrative_exists(self, tmp_path):
        """既有敘事非空＋update 帶 cards 沒帶 intent_md → 整筆拒絕，檔案不變。"""
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, self._first_update())
        before = (dossier_dir / "intent.md").read_text(encoding="utf-8")

        followup = {"cards": [{"type": "flow", "title": "借用流程"}]}
        with pytest.raises(DossierWriteError, match="整份重寫"):
            write_dossier(dossier_dir, followup)

        after = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert after == before, "被拒絕的 update 不應動到既有 intent.md（fail-closed）"

    def test_contradictions_without_intent_md_rejected_when_narrative_exists(self, tmp_path):
        """既有敘事非空＋update 只帶 contradictions 沒帶 intent_md → 同樣整筆拒絕。"""
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, self._first_update())
        before = (dossier_dir / "intent.md").read_text(encoding="utf-8")

        followup = {
            "contradictions": [{"description": "免費 vs 營收", "resolved": False}],
        }
        with pytest.raises(DossierWriteError, match="intent_md"):
            write_dossier(dossier_dir, followup)

        after = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert after == before

    def test_blank_intent_md_also_rejected_when_narrative_exists(self, tmp_path):
        """intent_md 帶空白字串等同沒帶：一樣會清空敘事段，也要拒絕。"""
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, self._first_update())

        followup = {
            "intent_md": "   ",  # 空白字串：渲染時等同沒有敘事
            "cards": [{"type": "flow", "title": "借用流程"}],
        }
        with pytest.raises(DossierWriteError, match="整份重寫"):
            write_dossier(dossier_dir, followup)

    def test_cards_with_full_intent_md_accepted(self, tmp_path):
        """update 帶完整 intent_md（整份重寫）→ 正常通過，敘事段更新。"""
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, self._first_update())

        followup = {
            "intent_md": "## 意圖概述（更新）\n\n擴大到整個街區。",
            "cards": [{"type": "flow", "title": "借用流程"}],
        }
        write_dossier(dossier_dir, followup)  # 不應 raise

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "擴大到整個街區" in content, "新敘事段應寫入"
        assert "借用流程" in content, "新卡片應寫入"

    def test_cards_without_intent_md_ok_on_fresh_dossier(self, tmp_path):
        """全新卷宗（沒有 intent.md）帶 cards 沒帶 intent_md → 照舊允許（回歸防護）。"""
        dossier_dir = tmp_path / "dossier"
        update = {"cards": [{"type": "intent", "title": "第一張卡"}]}
        write_dossier(dossier_dir, update)  # 不應 raise
        assert (dossier_dir / "intent.md").exists()

    def test_cards_without_intent_md_ok_when_existing_narrative_empty(self, tmp_path):
        """既有 intent.md 敘事段本來就是空的（cards-only 卷宗）→ 重跑不應被擋（冪等）。"""
        dossier_dir = tmp_path / "dossier"
        update = {"cards": [{"type": "intent", "title": "第一張卡"}]}
        write_dossier(dossier_dir, update)
        write_dossier(dossier_dir, update)  # 第二次也不應 raise

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "第一張卡" in content


# ---------------------------------------------------------------------------
# 6c. contradictions 單獨帶（沒有 cards）也要渲染矛盾區塊
#     （現況會被略過：沒有 cards 鍵時整段 render 都不會跑）
# ---------------------------------------------------------------------------

class TestContradictionsWithoutCards:
    def test_contradictions_only_renders_block(self, tmp_path):
        """update 只帶 contradictions（沒有 cards 鍵）→ intent.md 要有矛盾區塊。"""
        update = {
            "contradictions": [
                {"description": "escalation 排人工 vs 主管信要 owner", "resolved": False},
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        intent_path = dossier_dir / "intent.md"
        assert intent_path.exists(), "只帶 contradictions 時 intent.md 也應被寫出"
        content = intent_path.read_text(encoding="utf-8")
        assert "## 矛盾（點名紀錄）" in content, "矛盾區塊不應因沒帶 cards 而被略過"
        assert "escalation 排人工 vs 主管信要 owner" in content

    def test_contradictions_with_intent_md_but_no_cards(self, tmp_path):
        """帶 intent_md＋contradictions（沒有 cards）→ 敘事段與矛盾區塊都在。"""
        update = {
            "intent_md": "## 意圖概述\n\n內部客訴分流系統。",
            "contradictions": [
                {"description": "全自動分流 vs 保留人工回覆", "resolved": True},
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "內部客訴分流系統" in content, "敘事段應保留"
        assert "全自動分流 vs 保留人工回覆（已解）" in content, "已解矛盾應標（已解）"

    def test_contradictions_only_rerun_idempotent(self, tmp_path):
        """只帶 contradictions 的 update 重跑兩次，intent.md 位元相同（冪等）。"""
        update = {
            "contradictions": [
                {"description": "免費服務 vs 永續營收", "resolved": False},
            ],
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)
        first = (dossier_dir / "intent.md").read_bytes()
        write_dossier(dossier_dir, update)
        second = (dossier_dir / "intent.md").read_bytes()
        assert first == second


# ---------------------------------------------------------------------------
# 7. 回歸防護：沒給 cards 時行為與現狀完全相同
# ---------------------------------------------------------------------------

class TestBackwardCompatibility:
    def test_no_cards_key_writes_intent_md_directly(self, tmp_path):
        """沒有 cards 鍵時，intent.md 直接等於 intent_md 文字（不加卡片區塊）。"""
        update = {
            "intent_md": "## 純文字意圖描述",
        }
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update)

        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert content == "## 純文字意圖描述", (
            "沒有 cards 鍵時，intent.md 應完全等於 intent_md（不加任何卡片區塊）"
        )
        assert "## 意圖卡" not in content, "沒有 cards 鍵時不應有卡片區塊標題"
        assert "## 流程卡" not in content
        assert "## 價值假設卡" not in content

    def test_no_cards_key_does_not_affect_other_fields(self, tmp_path):
        """沒有 cards 鍵時，diagrams／session／README 行為完全不變。"""
        import json as _json

        # 直接用 update_bridge.json 的結構（含 diagrams），套上 catalog-mini
        update_bridge = _json.loads(
            (FIXTURES / "update_bridge.json").read_text(encoding="utf-8")
        )
        catalog_mini = FIXTURES / "dossier" / "catalog-mini.json"
        dossier_dir = tmp_path / "dossier"

        result = write_dossier(dossier_dir, update_bridge, catalog_path=catalog_mini)

        assert (dossier_dir / "intent.md").exists(), "intent.md 應已寫入"
        assert (dossier_dir / "README.md").exists(), "README.md 應已生成"
        assert result["readme_entries"] == 1


# ---------------------------------------------------------------------------
# FR-34／FR-35：兩個新選填欄位落盤到 intent.md 的渲染（Python 技能形態同步，T-19）
# ---------------------------------------------------------------------------

class TestNewOptionalFieldRendering:
    """value 卡的 howToVerify 與 flow 卡的 doneLooksLike 渲染進 intent.md。"""

    def test_value_card_how_to_verify_rendered(self, tmp_path):
        """value 卡的 howToVerify 以「（怎麼驗：...）」渲染進 intent.md（FR-34）。"""
        dossier_dir = tmp_path / "dossier"
        update = {
            "intent_md": "## 意圖概述\n\n全家記帳 App。",
            "cards": [
                {
                    "type": "value",
                    "title": "看得到花費就會省錢",
                    "status": "assumption",
                    "howToVerify": "先問太太上次想省錢缺的是不是看到數字",
                }
            ],
        }
        write_dossier(dossier_dir, update)
        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "怎麼驗：先問太太上次想省錢缺的是不是看到數字" in content

    def test_flow_card_done_looks_like_rendered(self, tmp_path):
        """flow 卡的 doneLooksLike 以「（成了的樣子：...）」渲染進 intent.md（FR-35）。"""
        dossier_dir = tmp_path / "dossier"
        update = {
            "intent_md": "## 意圖概述\n\n全家記帳 App。",
            "cards": [
                {
                    "type": "flow",
                    "title": "三秒記完一筆",
                    "doneLooksLike": "超市結完帳走到停車場前記完",
                }
            ],
        }
        write_dossier(dossier_dir, update)
        content = (dossier_dir / "intent.md").read_text(encoding="utf-8")
        assert "成了的樣子：超市結完帳走到停車場前記完" in content
