"""卷宗一致性檢查腳本（C-14）。

掃描一份卷宗，逐條套用確定性規則，回報違規清單。

CLI 用法：
    python src/jarvis/scripts/check_dossier.py <卷宗路徑> [--catalog p] [--lint]

出口碼：
  0 = 乾淨（印 OK＋統計）
  1 = 有違規（每條一行 JSON {"rule", "file", "detail"}）
  2 = 卷宗結構壞（缺 .design/、session.json 非法 JSON 或 schema 驗證失敗）

規則清單：
  D1  近似圖缺 approxNote：diagrams.json 的 approximate 條目 approxNote 空 → 違規；
      且 README.md 對應列須含該 approxNote 文字。
  D2  檔案一致性：diagrams.json 記錄的檔案必須存在；diagrams/ 下的檔案必須被記錄；
      session.json 的 diagrams[].file 也要存在（雙向＋session 三路對齊）。
  D3  session.json 過 schema（validate(obj,"session")）；不過 → exit 2。
  D4  session cards 有 unresolvedFields → intent.md 必須含「待釐清」與該欄位名。
  D5  session challenges 有 answered=false 且 architecture.md 存在時，
      architecture.md 的「## 未回應質詰」節必須列出該 angle；
      architecture.md 存在但缺此標題 → 違規。
  D-lint  （--lint 旗標）對所有 .mmd 跑 mmdlint，失敗 → 違規。

設計原則：
  - 每條規則是獨立純函式，可單獨測試。
  - fail-closed：結構損壞（缺目錄、JSON 解析失敗、schema 驗證失敗）→ exit 2。
  - 規則違規不擋其他規則繼續跑（蒐集完整清單後一起回報）。
  - type hints、zh-TW 白話註解、ensure_ascii=False。
  - UTF-8 reconfigure（Windows CLI 安全）。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from lib.asset_paths import find_assets_dir  # scripts 目錄在 sys.path

# 預設 catalog 路徑（assets/catalog.json，T-04 起兩形態共用資產搬到 assets/，
# 相對層數隨執行位置而異，用 find_assets_dir 往上搜尋，不寫死層數）
_DEFAULT_CATALOG = find_assets_dir(Path(__file__).resolve().parent) / "catalog.json"


# ─────────────────────────────────────────────────────────────────────────────
# 確定性規則函式（每條獨立、可單元測試）
# ─────────────────────────────────────────────────────────────────────────────


def check_d1_approx_note(
    diagrams_manifest: dict[str, dict],
    catalog_by_id: dict[str, dict],
    readme_text: str,
) -> list[dict]:
    """D1：近似圖缺 approxNote，或 README.md 對應列未含 approxNote 文字。

    每筆 diagrams.json 條目：
      1. 若 catalog 說 fidelity=approximate 而 diagrams.json 的 approxNote 空 → 違規。
      2. 若 approxNote 非空但 README.md 文字不含它 → 違規。

    Args:
        diagrams_manifest: `.design/diagrams.json` 已解析成 dict（file_rel → 條目）。
        catalog_by_id:     catalog 以 id 為鍵的 dict。
        readme_text:       README.md 全文。

    Returns:
        違規清單；無違規回空 list。
    """
    violations: list[dict] = []
    for file_rel, info in diagrams_manifest.items():
        catalog_id: str = info.get("catalogId", "")
        entry = catalog_by_id.get(catalog_id)
        if entry is None or entry.get("fidelity") != "approximate":
            continue  # 只檢查 approximate 條目

        approx_note: str | None = info.get("approxNote") or None

        if not approx_note:
            # 情況 1：approxNote 完全缺失
            violations.append({
                "rule": "D1",
                "file": ".design/diagrams.json",
                "detail": (
                    f"{catalog_id!r} 忠實度為 approximate，"
                    f"但 .design/diagrams.json 的 approxNote 為空"
                ),
            })
        elif approx_note not in readme_text:
            # 情況 2：approxNote 存在，但 README 未含該文字
            violations.append({
                "rule": "D1",
                "file": "README.md",
                "detail": (
                    f"{catalog_id!r} approxNote {approx_note!r} "
                    f"未出現在 README.md 對應列"
                ),
            })

    return violations


def check_d2_file_consistency(
    dossier_abs: Path,
    diagrams_manifest: dict[str, dict],
    session_diagrams: list[dict],
) -> list[dict]:
    """D2：檔案一致性三路對齊檢查。

    三個方向分別驗：
      (a) diagrams.json 記錄的每筆檔案必須在磁碟存在。
      (b) diagrams/ 目錄下的每個 .mmd 檔必須被 diagrams.json 記錄。
      (c) session.json 的 diagrams[].file 指向的檔案必須在磁碟存在。

    Args:
        dossier_abs:      卷宗根目錄（絕對路徑）。
        diagrams_manifest: `.design/diagrams.json` dict。
        session_diagrams: session.json 的 diagrams 陣列。

    Returns:
        違規清單。
    """
    violations: list[dict] = []
    diagrams_dir = dossier_abs / "diagrams"

    # (a) diagrams.json 記錄的檔案必須存在
    for file_rel in diagrams_manifest:
        abs_path = dossier_abs / file_rel
        if not abs_path.exists():
            violations.append({
                "rule": "D2",
                "file": ".design/diagrams.json",
                "detail": (
                    f"diagrams.json 記錄了 {file_rel!r}，但磁碟上找不到該檔案"
                ),
            })

    # (b) diagrams/ 下的 .mmd 必須被記錄（不含子目錄下的非 .mmd 檔）
    if diagrams_dir.is_dir():
        recorded = set(diagrams_manifest.keys())
        for mmd_path in diagrams_dir.rglob("*.mmd"):
            # 計算相對於卷宗根的路徑（用正斜線，與 diagrams.json 的 key 一致）
            rel = mmd_path.relative_to(dossier_abs).as_posix()
            if rel not in recorded:
                violations.append({
                    "rule": "D2",
                    "file": f"diagrams/{mmd_path.name}",
                    "detail": (
                        f"diagrams/ 下的 {rel!r} 未出現在 .design/diagrams.json"
                    ),
                })

    # (c) session.json 的 diagrams[].file 必須存在
    for diag in session_diagrams:
        file_rel = diag.get("file", "")
        if not file_rel:
            continue
        abs_path = dossier_abs / file_rel
        if not abs_path.exists():
            violations.append({
                "rule": "D2",
                "file": ".design/session.json",
                "detail": (
                    f"session.json diagrams[].file {file_rel!r} 在磁碟上不存在"
                ),
            })

    return violations


def check_d4_unresolved_fields(
    cards: list[dict],
    intent_text: str,
) -> list[dict]:
    """D4：session cards 有 unresolvedFields 的，intent.md 必須含「待釐清」與該欄位名。

    邏輯：
      - 逐張卡片，取 unresolvedFields 陣列。
      - 對每個欄位名稱：intent_text 必須同時含「待釐清」字串和該欄位名。
      - 兩者缺一 → 違規。

    Args:
        cards:       session 的 cards 陣列。
        intent_text: intent.md 全文（若檔案不存在則傳空字串）。

    Returns:
        違規清單。
    """
    violations: list[dict] = []
    has_pending_keyword = "待釐清" in intent_text

    for card in cards:
        unresolved: list[str] = card.get("unresolvedFields") or []
        for field_name in unresolved:
            # intent.md 必須同時含「待釐清」與欄位名
            if not has_pending_keyword or field_name not in intent_text:
                violations.append({
                    "rule": "D4",
                    "file": "intent.md",
                    "detail": (
                        f"卡片 {card.get('title', '')!r} 的 unresolvedFields "
                        f"包含 {field_name!r}，"
                        f"但 intent.md 未含「待釐清」與該欄位名"
                    ),
                })

    return violations


def check_d5_unanswered_challenges(
    challenges: list[dict],
    arch_text: str | None,
) -> list[dict]:
    """D5：session challenges 有 answered=false 且 architecture.md 存在時，
    architecture.md 的「## 未回應質詰」節必須列出該 angle。

    條件：
      - answered=false 的質詰 → 適用（answered=true 忽略）。
      - arch_text=None 表示 architecture.md 不存在 → 不觸發（無法列出）。
      - arch_text 存在但缺「## 未回應質詰」標題 → 違規。
      - 有標題但某 angle 未出現在節內 → 違規。

    Args:
        challenges: session.json 的 challenges 陣列。
        arch_text:  architecture.md 全文；None 表示檔案不存在。

    Returns:
        違規清單。
    """
    unanswered = [c for c in challenges if not c.get("answered", True)]
    if not unanswered:
        return []  # 沒有未回應質詰，D5 不適用

    if arch_text is None:
        return []  # architecture.md 不存在，D5 不適用

    violations: list[dict] = []

    # 檢查 architecture.md 是否有「## 未回應質詰」標題
    if "## 未回應質詰" not in arch_text:
        violations.append({
            "rule": "D5",
            "file": "architecture.md",
            "detail": (
                "architecture.md 存在且有未回應質詰，"
                "但缺少「## 未回應質詰」標題節"
            ),
        })
        return violations  # 缺標題就不再逐條比對 angle

    # 有標題：逐條確認 angle 出現在節內
    for challenge in unanswered:
        angle: str = challenge.get("angle", "")
        if angle and angle not in arch_text:
            violations.append({
                "rule": "D5",
                "file": "architecture.md",
                "detail": (
                    f"未回應質詰 {angle!r} 未出現在 architecture.md 的「## 未回應質詰」節"
                ),
            })

    return violations


def check_d_lint(dossier_abs: Path, manifest: dict[str, dict]) -> list[dict]:
    """D-lint：對 diagrams.json 記錄的所有 .mmd 跑 mmdlint，失敗 → 違規。

    只在 --lint 旗標時被呼叫。借用 mmdlint.lint_mmd()。

    Args:
        dossier_abs: 卷宗根目錄。
        manifest:    .design/diagrams.json 的 dict。

    Returns:
        違規清單（rule="D-lint"）。
    """
    from mmdlint import lint_mmd  # 在 sys.path 裡（scripts 目錄）

    violations: list[dict] = []
    for file_rel in manifest:
        abs_path = dossier_abs / file_rel
        if not abs_path.exists():
            continue  # 已由 D2 回報，此處略過
        result = lint_mmd(abs_path)
        if not result["ok"]:
            violation: dict = {
                "rule": "D-lint",
                "file": file_rel,
                "detail": f"mmdlint 失敗：{result['error']}",
            }
            # detail 已是白話；mmdc 英文原文另放 raw 鍵留給日誌
            # （決策 2026-07-12-error-plain-language-layer），沒有原文就不加鍵。
            if result.get("raw"):
                violation["raw"] = result["raw"]
            violations.append(violation)

    return violations


# ─────────────────────────────────────────────────────────────────────────────
# 主要函式：載入卷宗資料 → 套用規則 → 回傳結果
# ─────────────────────────────────────────────────────────────────────────────


def check_dossier(
    dossier_path: str | Path,
    catalog_path: str | Path | None = None,
    lint: bool = False,
) -> tuple[list[dict], int]:
    """一致性檢查主函式。

    Args:
        dossier_path: 卷宗根目錄。
        catalog_path: catalog.json 路徑；None 時用套件預設。
        lint:         True 時對所有 .mmd 跑 mmdlint（較慢）。

    Returns:
        (violations, exit_code)
          violations: 違規清單，每條 {"rule", "file", "detail"}。
          exit_code:  0=乾淨, 1=有違規, 2=結構損壞。
    """
    # ── 步驟 0：解析路徑 ───────────────────────────────────────────────────
    dossier_abs = Path(dossier_path).resolve()
    design_dir = dossier_abs / ".design"

    # ── 步驟 1：確認 .design/ 存在（結構檢查）─────────────────────────────
    if not design_dir.is_dir():
        return (
            [{"rule": "STRUCT", "file": ".design/", "detail": "缺少 .design/ 目錄"}],
            2,
        )

    # ── 步驟 2：讀取 session.json（JSON 解析失敗 → exit 2）────────────────
    session_path = design_dir / "session.json"
    if not session_path.exists():
        return (
            [{"rule": "STRUCT", "file": ".design/session.json",
              "detail": "缺少 .design/session.json"}],
            2,
        )

    try:
        session: dict[str, Any] = json.loads(session_path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as exc:
        return (
            [{"rule": "STRUCT", "file": ".design/session.json",
              "detail": f"session.json 非法 JSON：{exc}"}],
            2,
        )

    # ── 步驟 3：D3 — session schema 驗證（不過 → exit 2）─────────────────
    try:
        from lib.schema import SchemaValidationError, validate  # scripts 目錄在 sys.path
        validate(session, "session")
    except Exception as exc:
        return (
            [{"rule": "D3", "file": ".design/session.json",
              "detail": f"session.json schema 驗證失敗：{exc}"}],
            2,
        )

    # ── 步驟 4：讀取 catalog（找不到 → 結構錯誤）─────────────────────────
    resolved_catalog = (
        _DEFAULT_CATALOG
        if catalog_path is None
        else Path(catalog_path).resolve()
    )
    try:
        raw_catalog: list = json.loads(resolved_catalog.read_text(encoding="utf-8"))
        catalog_by_id: dict[str, dict] = {e["id"]: e for e in raw_catalog}
    except (OSError, json.JSONDecodeError) as exc:
        return (
            [{"rule": "STRUCT", "file": str(resolved_catalog),
              "detail": f"catalog 載入失敗：{exc}"}],
            2,
        )

    # ── 步驟 5：讀取 diagrams.json（若不存在視為空 dict）─────────────────
    diagrams_json_path = design_dir / "diagrams.json"
    if diagrams_json_path.exists():
        try:
            diagrams_manifest: dict[str, dict] = json.loads(
                diagrams_json_path.read_text(encoding="utf-8")
            )
        except (json.JSONDecodeError, OSError):
            diagrams_manifest = {}
    else:
        diagrams_manifest = {}

    # ── 步驟 6：讀取輔助文件（intent.md / README.md / architecture.md）───
    readme_path = dossier_abs / "README.md"
    readme_text = (
        readme_path.read_text(encoding="utf-8") if readme_path.exists() else ""
    )

    intent_path = dossier_abs / "intent.md"
    intent_text = (
        intent_path.read_text(encoding="utf-8") if intent_path.exists() else ""
    )

    arch_path = dossier_abs / "architecture.md"
    arch_text: str | None = (
        arch_path.read_text(encoding="utf-8") if arch_path.exists() else None
    )

    # ── 步驟 7：套用規則（蒐集全部違規）─────────────────────────────────
    all_violations: list[dict] = []

    # D1：近似圖缺 approxNote / README 未含
    all_violations.extend(
        check_d1_approx_note(diagrams_manifest, catalog_by_id, readme_text)
    )

    # D2：檔案一致性
    session_diagrams: list[dict] = session.get("diagrams") or []
    all_violations.extend(
        check_d2_file_consistency(dossier_abs, diagrams_manifest, session_diagrams)
    )

    # D4：待釐清欄位未落盤
    cards: list[dict] = session.get("cards") or []
    all_violations.extend(
        check_d4_unresolved_fields(cards, intent_text)
    )

    # D5：未回應質詰未列入 architecture.md
    challenges: list[dict] = session.get("challenges") or []
    all_violations.extend(
        check_d5_unanswered_challenges(challenges, arch_text)
    )

    # D-lint（--lint 旗標）
    if lint:
        all_violations.extend(check_d_lint(dossier_abs, diagrams_manifest))

    # ── 步驟 8：決定 exit code ───────────────────────────────────────────
    exit_code = 1 if all_violations else 0

    return all_violations, exit_code


# ─────────────────────────────────────────────────────────────────────────────
# CLI 進入點
# ─────────────────────────────────────────────────────────────────────────────


def _main(argv: list[str] | None = None) -> int:
    """CLI 主函式；回傳 exit code（0/1/2）。"""
    # Windows 主控台 cp950 → 強制 UTF-8
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(
        description="卷宗一致性檢查腳本（C-14）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "exit 0：乾淨；exit 1：有違規；exit 2：卷宗結構損壞\n"
            "違規以每條一行 JSON 格式輸出：{\"rule\", \"file\", \"detail\"}"
        ),
    )
    parser.add_argument("dossier", help="卷宗根目錄路徑")
    parser.add_argument("--catalog", default=None, help="catalog.json 路徑（預設套件內建）")
    parser.add_argument("--lint", action="store_true", help="對所有 .mmd 跑 mmdlint（較慢）")

    args = parser.parse_args(argv)

    violations, code = check_dossier(
        args.dossier,
        catalog_path=args.catalog,
        lint=args.lint,
    )

    if code == 0:
        # 乾淨：印 OK＋統計
        dossier_abs = Path(args.dossier).resolve()
        design_dir = dossier_abs / ".design"
        diagrams_json_path = design_dir / "diagrams.json"
        diagram_count = 0
        if diagrams_json_path.exists():
            try:
                manifest = json.loads(diagrams_json_path.read_text(encoding="utf-8"))
                diagram_count = len(manifest)
            except Exception:
                pass
        print(f"OK | 卷宗：{dossier_abs.name} | 圖：{diagram_count} 張 | 違規：0")
    elif code == 1:
        # 有違規：每條一行 JSON
        for v in violations:
            print(json.dumps(v, ensure_ascii=False))
    else:
        # 結構損壞：印到 stderr
        for v in violations:
            print(json.dumps(v, ensure_ascii=False), file=sys.stderr)

    return code


if __name__ == "__main__":
    sys.exit(_main())
