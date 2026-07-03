"""tests/test_dossier.py — C-05 卷宗寫入器 unit 測試。

使用自有 tests/fixtures/dossier/catalog-mini.json；不讀 src/jarvis/data/ 真檔。
遵循 TDD：先紅、再綠、最後重構。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

# conftest.py 已把 src/jarvis/scripts 加進 sys.path
from dossier import DossierWriteError, write_dossier
from lib.schema import SchemaValidationError

FIXTURES = Path(__file__).resolve().parent / "fixtures"
CATALOG_MINI = FIXTURES / "dossier" / "catalog-mini.json"
UPDATE_BRIDGE_PATH = FIXTURES / "update_bridge.json"


def _load_update_bridge() -> dict:
    """讀入 update_bridge.json fixture。"""
    return json.loads(UPDATE_BRIDGE_PATH.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# 1. Happy Path：基本寫入 + 冪等
# ---------------------------------------------------------------------------

class TestHappyPath:
    def test_writes_expected_files(self, tmp_path):
        """寫入成功後應產生 intent.md、diagrams/00-bridge.mmd、README.md、.design/session.json。"""
        update = _load_update_bridge()
        dossier_dir = tmp_path / "dossier"
        result = write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert (dossier_dir / "intent.md").exists(), "intent.md 應已寫入"
        assert (dossier_dir / "diagrams" / "00-bridge.mmd").exists(), "diagrams/00-bridge.mmd 應已寫入"
        assert (dossier_dir / "README.md").exists(), "README.md 應已生成"
        assert (dossier_dir / ".design" / "session.json").exists(), ".design/session.json 應已寫入"

    def test_readme_contains_bridge_row_with_approx_note(self, tmp_path):
        """README.md 應含 bridge 那列，且含括號近似圖說明。"""
        update = _load_update_bridge()
        dossier_dir = tmp_path / "dossier"
        write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        readme = (dossier_dir / "README.md").read_text(encoding="utf-8")
        assert "bridge" in readme.lower() or "開場橋接圖" in readme, \
            "README 應包含 bridge 圖的中文名或 id"
        assert "（" in readme and "）" in readme, \
            "README 應含近似圖括號說明（approxNote）"
        # 驗證 approxNote 內容出現在 README
        approx_note = update["diagrams"][0]["approxNote"]
        assert approx_note in readme, "README 應含完整的 approxNote 文字"

    def test_returns_correct_report(self, tmp_path):
        """回傳的 WriteReport 應包含 written 列表與 readme_entries 計數。"""
        update = _load_update_bridge()
        dossier_dir = tmp_path / "dossier"
        result = write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert "written" in result, "回傳值應有 written 鍵"
        assert "readme_entries" in result, "回傳值應有 readme_entries 鍵"
        assert result["readme_entries"] == 1, "此 update 恰好有 1 張圖，readme_entries 應為 1"
        # 關鍵路徑都在 written 裡
        written_str = " ".join(result["written"])
        assert "intent.md" in written_str
        assert "diagrams/00-bridge.mmd" in written_str or "diagrams\\00-bridge.mmd" in written_str
        assert "session.json" in written_str

    def test_idempotent(self, tmp_path):
        """重跑同一 update，所有檔案的內容位元應完全相同（冪等）。"""
        update = _load_update_bridge()
        dossier_dir = tmp_path / "dossier"

        write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        # 記錄第一次寫入後的所有檔案內容
        files_before: dict[str, bytes] = {}
        for f in sorted(dossier_dir.rglob("*")):
            if f.is_file():
                rel = f.relative_to(dossier_dir).as_posix()
                files_before[rel] = f.read_bytes()

        # 重跑相同 update
        write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        # 驗證所有檔案內容完全一致
        for f in sorted(dossier_dir.rglob("*")):
            if f.is_file():
                rel = f.relative_to(dossier_dir).as_posix()
                assert rel in files_before, f"{rel} 是重跑後新增的檔案（不應新增）"
                assert f.read_bytes() == files_before[rel], \
                    f"{rel} 在重跑後內容改變（應冪等）"


# ---------------------------------------------------------------------------
# 2. 近似圖無任何 approxNote → raise，不寫任何檔案
# ---------------------------------------------------------------------------

class TestMissingApproxNote:
    def test_raise_dossier_write_error_no_files(self, tmp_path, monkeypatch):
        """近似圖無任何 approxNote → raise DossierWriteError，連骨架都不寫。

        用 monkeypatch 注入一個模擬的 catalog 查詢結果（跳過 catalog schema 驗證），
        讓 bridge 條目有 fidelity=approximate 但無 approxNote；
        同時 update 的 diagram item 也不提供 approxNote。
        預期：DossierWriteError、dossier 目錄完全不存在。
        """
        import dossier as dossier_mod

        # 模擬 catalog 返回近似圖但無 approxNote 的條目
        fake_catalog: dict[str, dict] = {
            "bridge": {
                "id": "bridge",
                "name": "開場橋接圖",
                "fidelity": "approximate",
                # approxNote 刻意缺失
            }
        }
        monkeypatch.setattr(dossier_mod, "_load_catalog_by_id", lambda _path: fake_catalog)

        update = {
            "diagrams": [
                {
                    "catalogId": "bridge",
                    "file": "diagrams/00-bridge.mmd",
                    "mermaid": "flowchart LR\n  A --> B",
                    # approxNote 也不提供
                }
            ]
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises(DossierWriteError, match="approxNote"):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        # 確認沒有任何目錄或檔案被建立
        assert not dossier_dir.exists(), \
            "驗證失敗時不應建立卷宗目錄（連骨架新檔都不留半套內容）"


# ---------------------------------------------------------------------------
# 3. session 含非法列舉 → 整筆拒絕
# ---------------------------------------------------------------------------

class TestInvalidSession:
    def test_invalid_phase_rejects_entire_update(self, tmp_path):
        """session.phase 含非法值 → 整筆 update 拒絕，intent.md 也不寫。"""
        update = {
            "intent_md": "## 意圖測試段落",
            "session": {
                "phase": "not_a_valid_phase",  # 非法的 phase
                "axisMaturity": {
                    "problemAndAudience": 0.3,
                    "userFlow": 0.3,
                    "businessValue": 0.3,
                },
                "intentCategory": "unclear",
            },
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        # intent.md 不應被寫入（整筆拒絕）
        assert not (dossier_dir / "intent.md").exists(), \
            "驗證失敗時 intent.md 不應被寫入"

    def test_invalid_intent_category_rejects_entire_update(self, tmp_path):
        """session.intentCategory 含非法值 → 整筆拒絕。"""
        update = {
            "session": {
                "phase": "intent_open",
                "axisMaturity": {
                    "problemAndAudience": 0.2,
                    "userFlow": 0.2,
                    "businessValue": 0.2,
                },
                "intentCategory": "THIS_DOES_NOT_EXIST",  # 非法值
            }
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises((DossierWriteError, SchemaValidationError)):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert not dossier_dir.exists(), "驗證失敗時不應建立卷宗目錄"


# ---------------------------------------------------------------------------
# 4. 路徑逃逸防護（O-1 約束）
# ---------------------------------------------------------------------------

class TestPathTraversal:
    def test_relative_traversal_rejected(self, tmp_path):
        """file='../evil.mmd' → DossierWriteError（違反 O-1 卷宗邊界）。"""
        update = {
            "diagrams": [
                {
                    "catalogId": "bridge",
                    "file": "../evil.mmd",  # 試圖逃逸出卷宗目錄
                    "mermaid": "flowchart LR\n  A --> B",
                    "approxNote": "近似圖備註",
                }
            ]
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises(DossierWriteError, match="O-1"):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert not dossier_dir.exists(), "路徑逃逸被拒時不應建立卷宗目錄"

    def test_absolute_path_rejected(self, tmp_path):
        """file 為絕對路徑 → DossierWriteError（違反 O-1 卷宗邊界）。"""
        # 用 tmp_path.parent 組出絕對路徑（保證不在 dossier_dir 內）
        absolute_file = str(tmp_path.parent / "evil.mmd")
        update = {
            "diagrams": [
                {
                    "catalogId": "bridge",
                    "file": absolute_file,
                    "mermaid": "flowchart LR\n  A --> B",
                    "approxNote": "近似圖備註",
                }
            ]
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises(DossierWriteError, match="O-1"):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert not dossier_dir.exists(), "絕對路徑被拒時不應建立卷宗目錄"

    def test_deep_traversal_rejected(self, tmp_path):
        """file='sub/../../evil.mmd' → DossierWriteError（深層路徑逃逸）。"""
        update = {
            "diagrams": [
                {
                    "catalogId": "bridge",
                    "file": "sub/../../evil.mmd",
                    "mermaid": "flowchart LR\n  A --> B",
                    "approxNote": "近似圖備註",
                }
            ]
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises(DossierWriteError, match="O-1"):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert not dossier_dir.exists(), "深層路徑逃逸被拒時不應建立卷宗目錄"


# ---------------------------------------------------------------------------
# 5. 必填欄位缺失 → fail-closed（不落盤半套）
# ---------------------------------------------------------------------------

class TestMissingRequiredFields:
    def test_missing_mermaid_rejects_entire_update(self, tmp_path):
        """diagrams[].mermaid 缺失 → DossierWriteError，且連骨架都不寫（fail-closed）。

        迴歸防護：過去此情境會在寫入階段拋 KeyError，違反「先全部驗證、後才落盤」合約。
        """
        update = {
            "intent_md": "## 意圖說明",  # 若非 fail-closed，intent.md 會先被寫入
            "diagrams": [
                {
                    "catalogId": "bridge",
                    "file": "diagrams/00-bridge.mmd",
                    # "mermaid" 刻意缺失
                    "approxNote": "近似圖備註",
                }
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises(DossierWriteError, match="mermaid"):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert not dossier_dir.exists(), (
            "mermaid 缺失被拒時不應建立卷宗目錄（intent.md 也不得被寫入）"
        )

    def test_empty_file_rejects_entire_update(self, tmp_path):
        """diagrams[].file 為空字串 → DossierWriteError，且連骨架都不寫（fail-closed）。

        迴歸防護：空的 file 字串通過路徑安全檢查，但在寫入階段會 PermissionError，
        違反「先全部驗證、後才落盤」合約。
        """
        update = {
            "intent_md": "## 意圖說明",
            "diagrams": [
                {
                    "catalogId": "bridge",
                    "file": "",  # 空字串
                    "mermaid": "flowchart LR\n  A --> B",
                    "approxNote": "近似圖備註",
                }
            ],
        }
        dossier_dir = tmp_path / "dossier"

        with pytest.raises(DossierWriteError):
            write_dossier(dossier_dir, update, catalog_path=CATALOG_MINI)

        assert not dossier_dir.exists(), (
            "file 為空字串被拒時不應建立卷宗目錄（intent.md 也不得被寫入）"
        )
