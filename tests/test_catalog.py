"""C-02 圖目錄資料測試（TDD，spec/08 §8.7）。

這份測試讀真實的 assets/catalog.json（T-04 起兩形態共用資產搬到 repo 根），
就是在驗 C-02 的資料正確性。conftest.py 已把 src/jarvis/scripts 加進
sys.path，所以可以直接 import lib.catalog。
"""
from __future__ import annotations

import pytest
from pathlib import Path

# conftest 已注入 sys.path，直接 import 即可
from lib.catalog import CatalogLookupError, get_entry, load_catalog

# 原生型別允許清單（ADR-12：只有 mermaid-to-excalidraw 可原生轉入畫布成為
# 可編輯元素的這 5 種能標 native；journey 依新判準已移出，改標 approximate）
NATIVE_TYPES = frozenset(
    ["sequenceDiagram", "erDiagram", "stateDiagram-v2", "classDiagram", "flowchart"]
)
# mindmap 與 table 一律是近似呈現法，絕不可以是 native
NEVER_NATIVE_TYPES = frozenset(["mindmap", "table"])

CATALOG_PATH = (
    Path(__file__).resolve().parent.parent / "assets" / "catalog.json"
)


# ── fixture ──────────────────────────────────────────────────────────────────

@pytest.fixture(scope="module")
def catalog() -> tuple[dict, ...]:
    """載入並驗證真實 catalog.json，供模組內所有測試共用。"""
    return load_catalog(str(CATALOG_PATH))


# ── 基本結構測試 ──────────────────────────────────────────────────────────────

def test_catalog_has_exactly_23_entries(catalog: tuple[dict, ...]) -> None:
    """spec §8.7 明訂共 23 張圖。"""
    assert len(catalog) == 23, f"預期 23 筆，實際 {len(catalog)} 筆"


def test_catalog_ids_are_unique(catalog: tuple[dict, ...]) -> None:
    """每個 id 必須唯一，重複代表資料有誤。"""
    ids = [entry["id"] for entry in catalog]
    assert len(ids) == len(set(ids)), f"發現重複 id：{set(x for x in ids if ids.count(x) > 1)}"


# ── 忠實度與呈現法規則 ────────────────────────────────────────────────────────

def test_native_entries_use_only_valid_native_types(catalog: tuple[dict, ...]) -> None:
    """fidelity=native 的呈現法必須在 6 種原生型別內（spec §8.7）。"""
    violations = [
        entry["id"]
        for entry in catalog
        if entry["fidelity"] == "native" and entry["mermaidType"] not in NATIVE_TYPES
    ]
    assert not violations, f"以下 native 圖用了非原生呈現法：{violations}"


def test_mindmap_and_table_are_never_native(catalog: tuple[dict, ...]) -> None:
    """mindmap 與 table 一律算近似，永遠不可以標成 native（spec §8.7）。"""
    violations = [
        entry["id"]
        for entry in catalog
        if entry["mermaidType"] in NEVER_NATIVE_TYPES and entry["fidelity"] == "native"
    ]
    assert not violations, f"mindmap/table 不得是 native：{violations}"


def test_approximate_entries_have_nonempty_approxNote(catalog: tuple[dict, ...]) -> None:
    """所有 fidelity=approximate 的圖，approxNote 必填（ADR-3，schema 層已強制）。

    這裡額外驗字串非空，防止萬一 schema 允許空字串的邊角情況。
    """
    violations = [
        entry["id"]
        for entry in catalog
        if entry["fidelity"] == "approximate"
        and not entry.get("approxNote", "").strip()
    ]
    assert not violations, f"以下近似圖缺 approxNote：{violations}"


def test_journey_is_approximate_with_approxNote(catalog: tuple[dict, ...]) -> None:
    """journey 依 ADR-12 新判準重標為 approximate——它不在 mermaid-to-excalidraw
    可原生轉入畫布的五型內，AI 起草改走 skeleton 直出。正面斷言鎖住判準（防未來
    回退成 native），且近似圖 approxNote 必填。
    """
    journey_entry = next((e for e in catalog if e["id"] == "journey"), None)
    assert journey_entry is not None, "catalog 中找不到 id=journey 的條目"
    assert journey_entry["fidelity"] == "approximate", (
        "journey 依 ADR-12 應為 approximate（不在可原生轉入畫布的五型內）"
    )
    note = journey_entry.get("approxNote", "").strip()
    assert note, "journey 的 approxNote 不得為空（近似圖必附）"


# ── 建置階段（priority）測試 ──────────────────────────────────────────────────

def test_bridge_is_the_only_p0_entry(catalog: tuple[dict, ...]) -> None:
    """spec §8.7 明訂 bridge 是唯一 P0 圖。"""
    p0_entries = [entry["id"] for entry in catalog if entry["priority"] == "P0"]
    assert p0_entries == ["bridge"], f"P0 圖應只有 bridge，實際：{p0_entries}"


# ── load_catalog / get_entry API 測試 ────────────────────────────────────────

def test_get_entry_bridge_returns_flowchart(catalog: tuple[dict, ...]) -> None:
    """get_entry('bridge') 應回傳 mermaidType=flowchart（驗收情境 2）。"""
    entry = get_entry(catalog, "bridge")
    assert entry["mermaidType"] == "flowchart"


def test_get_entry_nonexist_raises_CatalogLookupError(catalog: tuple[dict, ...]) -> None:
    """查無此 id 應 raise CatalogLookupError（fail-closed，不回 None）。"""
    with pytest.raises(CatalogLookupError):
        get_entry(catalog, "nonexist")


def test_load_catalog_returns_tuple(catalog: tuple[dict, ...]) -> None:
    """load_catalog 回傳的是不可變的 tuple，不是 list。"""
    assert isinstance(catalog, tuple)


def test_all_required_fields_present(catalog: tuple[dict, ...]) -> None:
    """每一筆都要有 id/name/half/phase/mermaidType/fidelity/seed/priority 八個必填欄位。"""
    required = {"id", "name", "half", "phase", "mermaidType", "fidelity", "seed", "priority"}
    for entry in catalog:
        missing = required - entry.keys()
        assert not missing, f"id={entry.get('id', '?')} 缺欄位：{missing}"


# ── 具體 id 存在性驗收（23 張齊全）────────────────────────────────────────────

def test_all_23_ids_exist(catalog: tuple[dict, ...]) -> None:
    """逐一確認 spec §8.7 列出的 23 個 id 都在 catalog 中。"""
    expected_ids = {
        "bridge", "journey", "impact-map", "use-case", "story-map",
        "value-stream", "capability-map", "high-level-arch", "sequence",
        "data-flow", "er", "state", "component", "dependency", "request-flow",
        "c4-container", "c4-context", "c4-component", "c4-code",
        "deployment", "network", "ha", "scalability",
    }
    actual_ids = {entry["id"] for entry in catalog}
    missing = expected_ids - actual_ids
    assert not missing, f"catalog 缺少以下 id：{missing}"
