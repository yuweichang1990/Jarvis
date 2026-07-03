"""卷宗寫入器（C-05）。

照 spec/08 §8.2 的卷宗佈局寫檔——intent.md、diagrams/*.mmd、
README.md 索引、.design/session.json（經 C-01 schema 驗證後才落盤）。
只在卷宗目錄內寫（約束 O-1）；所有驗證先行、後才落盤（fail-closed）。

CLI 用法：
    python src/jarvis/scripts/dossier.py write \\
        --dossier <dir> --update <update.json> [--catalog <path>]
    成功 exit 0，stdout 為 WriteReport JSON；
    驗證失敗 exit 2，stderr 說明原因。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from lib.schema import SchemaValidationError, validate


class DossierWriteError(Exception):
    """卷宗寫入被拒絕；訊息說明原因（路徑逃逸、approxNote 缺失、catalogId 不存在等）。"""


# 預設 catalog 路徑：src/jarvis/data/catalog.json
_DEFAULT_CATALOG = Path(__file__).resolve().parent.parent / "data" / "catalog.json"


# ---------------------------------------------------------------------------
# 內部工具函式（部分作為模組層級函式，以便測試時 monkeypatch）
# ---------------------------------------------------------------------------


def _load_catalog_by_id(catalog_path: Path) -> dict[str, dict]:
    """載入並以 catalog schema 驗證圖目錄，回傳以 id 為鍵的字典。

    catalog_path 不存在、JSON 格式錯誤、schema 不符 → 各自拋出對應例外；
    呼叫端（write_dossier）負責包裝成適當的 DossierWriteError。
    """
    raw: Any = json.loads(catalog_path.read_text(encoding="utf-8"))
    entries: list[dict] = validate(raw, "catalog")  # 回傳 deep copy；失敗 raise
    return {e["id"]: e for e in entries}


def _check_file_path_safe(file_str: str, dossier_abs: Path) -> None:
    """驗證 file 是卷宗目錄內的相對路徑（拒絕絕對路徑與 ../ 逃逸）。

    違規 → raise DossierWriteError，訊息含「O-1」以便測試斷言。
    """
    p = Path(file_str)
    if p.is_absolute():
        raise DossierWriteError(
            f"diagrams[].file 不得為絕對路徑：{file_str!r}（違反 O-1 卷宗邊界）"
        )
    # 解析後確認仍在卷宗目錄之內（防止 ../ 等深層逃逸）
    resolved = (dossier_abs / p).resolve()
    try:
        resolved.relative_to(dossier_abs)
    except ValueError:
        raise DossierWriteError(
            f"diagrams[].file 不得逃逸出卷宗目錄：{file_str!r}（違反 O-1 卷宗邊界）"
        )


def _resolve_approx_note(diag_update: dict, catalog_entry: dict) -> str | None:
    """計算近似圖的有效 approxNote：update 優先、否則退回 catalog。

    回傳值：
    - fidelity=native 的條目 → None（不需要）
    - fidelity=approximate 且找到 approxNote → 字串
    - fidelity=approximate 且兩者皆無 → None（呼叫端判斷是否 raise）
    """
    if catalog_entry.get("fidelity") != "approximate":
        return None
    note: str | None = diag_update.get("approxNote") or catalog_entry.get("approxNote")
    return note if note else None


def _validate_all(
    update: dict,
    dossier_abs: Path,
    catalog_by_id: dict[str, dict],
) -> list[dict]:
    """先全部驗證、不寫任何檔案。

    回傳已解析好 effective_approx_note 的圖列表（每項含 diag、entry、approx_note）。
    任何驗證失敗 → raise DossierWriteError 或 SchemaValidationError。
    """
    diagrams: list[dict] = update.get("diagrams") or []
    result: list[dict] = []

    for diag in diagrams:
        file_str: str = diag.get("file", "")

        # ⓪ 必填欄位前置檢查（file 非空、mermaid 存在）；
        #    必須在路徑解析與落盤之前完成，以確保 fail-closed：
        #    任何一項缺失 → 整筆 update 拒絕，不落盤半套。
        if not file_str:
            raise DossierWriteError(
                "diagrams[].file 為必填欄位且不得為空字串"
            )
        if "mermaid" not in diag:
            raise DossierWriteError(
                f"diagrams[].mermaid 為必填欄位（file={file_str!r} 缺少 mermaid 內容）"
            )

        # ① 路徑安全檢查（O-1）
        _check_file_path_safe(file_str, dossier_abs)

        # ② catalogId 查詢（查無 → fail-closed）
        catalog_id: str = diag.get("catalogId", "")
        if catalog_id not in catalog_by_id:
            raise DossierWriteError(
                f"catalogId {catalog_id!r} 不在圖目錄中；"
                f"請確認 catalog 資料是否正確"
            )
        entry = catalog_by_id[catalog_id]

        # ③ 近似圖 approxNote 驗證（ADR-3）
        approx_note = _resolve_approx_note(diag, entry)
        if entry.get("fidelity") == "approximate" and approx_note is None:
            raise DossierWriteError(
                f"catalogId {catalog_id!r} 的忠實度為 approximate，"
                f"但 update 與 catalog 均未提供 approxNote（ADR-3）"
            )

        result.append({"diag": diag, "entry": entry, "approx_note": approx_note})

    # ④ session 驗證（不合法 → 整筆拒絕）
    session = update.get("session")
    if session is not None:
        validate(session, "session")  # 失敗 raise SchemaValidationError

    return result


def _generate_readme(dossier_abs: Path, diagrams_manifest: dict) -> int:
    """整份重生 README.md（列出文件存在狀態與所有圖表），回傳圖表列數。

    天然冪等：每次從當前狀態全量重新生成，不累積舊內容。
    """
    lines: list[str] = []
    lines.append("# 卷宗索引\n")
    lines.append("\n")

    # 文件存在狀態
    lines.append("## 文件\n")
    lines.append("\n")
    intent_exists = (dossier_abs / "intent.md").exists()
    arch_exists = (dossier_abs / "architecture.md").exists()
    lines.append(f"- intent.md：{'✓ 存在' if intent_exists else '（尚未建立）'}\n")
    lines.append(f"- architecture.md：{'✓ 存在' if arch_exists else '（尚未建立）'}\n")

    # 圖表清單
    lines.append("\n")
    lines.append("## 圖表\n")
    lines.append("\n")

    readme_entries = 0
    if not diagrams_manifest:
        lines.append("（尚無圖表）\n")
    else:
        lines.append("| 圖名 | 檔案 | 備註 |\n")
        lines.append("|---|---|---|\n")
        for file_rel, info in sorted(diagrams_manifest.items()):
            name: str = info.get("name") or info.get("catalogId", file_rel)
            approx_note: str | None = info.get("approxNote")
            note_str = f"（{approx_note}）" if approx_note else ""
            lines.append(f"| {name} | {file_rel} | {note_str} |\n")
            readme_entries += 1

    readme_path = dossier_abs / "README.md"
    readme_path.write_text("".join(lines), encoding="utf-8")
    return readme_entries


# ---------------------------------------------------------------------------
# 公開 API
# ---------------------------------------------------------------------------


def write_dossier(
    dossier_path: str | Path,
    update: dict,
    catalog_path: str | Path | None = None,
) -> dict:
    """卷宗寫入器主函式。

    update（DossierUpdate）鍵：
      intent_md?        → intent.md 內容（str）
      architecture_md?  → architecture.md 內容（str）
      session?          → SessionState dict（先 validate("session") 再寫 .design/session.json）
      diagrams?         → [{catalogId, file, mermaid, approxNote?}]

    行為（fail-closed）：
      1. 全部驗證先行（路徑安全、catalogId 存在、近似圖 approxNote、session schema）
      2. 所有驗證通過後才開始落盤——不落盤半套
      3. 維護 .design/diagrams.json 清單；README.md 每次整份重生（天然冪等）

    回傳 WriteReport = {"written": [相對路徑...], "readme_entries": int}。
    """
    dossier_abs = Path(dossier_path).resolve()
    diagrams: list[dict] = update.get("diagrams") or []

    # 解析 catalog 路徑並載入（只在有圖的情況下需要）
    if diagrams:
        resolved_catalog = (
            _DEFAULT_CATALOG if catalog_path is None else Path(catalog_path).resolve()
        )
        try:
            catalog_by_id = _load_catalog_by_id(resolved_catalog)
        except (OSError, json.JSONDecodeError) as exc:
            raise DossierWriteError(f"catalog 載入失敗：{exc}") from exc
        # SchemaValidationError（catalog 本身不合法）直接往上拋，呼叫端可辨識
    else:
        catalog_by_id = {}

    # ── 先全部驗證、不寫任何檔案 ──────────────────────────────────────────
    validated_diagrams = _validate_all(update, dossier_abs, catalog_by_id)

    # ── 驗證全部通過，開始落盤 ────────────────────────────────────────────
    written: list[str] = []

    # 建立骨架目錄
    (dossier_abs / "diagrams").mkdir(parents=True, exist_ok=True)
    (dossier_abs / ".design").mkdir(parents=True, exist_ok=True)

    # intent.md
    intent_md: str | None = update.get("intent_md")
    if intent_md is not None:
        (dossier_abs / "intent.md").write_text(intent_md, encoding="utf-8")
        written.append("intent.md")

    # architecture.md
    arch_md: str | None = update.get("architecture_md")
    if arch_md is not None:
        (dossier_abs / "architecture.md").write_text(arch_md, encoding="utf-8")
        written.append("architecture.md")

    # 圖檔（diagrams/*.mmd 等）
    for item in validated_diagrams:
        diag = item["diag"]
        file_rel: str = diag["file"]
        file_abs = dossier_abs / file_rel
        file_abs.parent.mkdir(parents=True, exist_ok=True)
        file_abs.write_text(diag["mermaid"], encoding="utf-8")
        written.append(file_rel)

    # .design/session.json
    session = update.get("session")
    if session is not None:
        session_path = dossier_abs / ".design" / "session.json"
        session_path.write_text(
            json.dumps(session, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        written.append(".design/session.json")

    # .design/diagrams.json — 累積式清單（同 file key 覆寫，保留舊條目）
    manifest_path = dossier_abs / ".design" / "diagrams.json"
    if manifest_path.exists():
        try:
            manifest: dict[str, dict] = json.loads(
                manifest_path.read_text(encoding="utf-8")
            )
        except (OSError, json.JSONDecodeError):
            manifest = {}
    else:
        manifest = {}

    for item in validated_diagrams:
        diag = item["diag"]
        entry = item["entry"]
        file_rel = diag["file"]
        manifest[file_rel] = {
            "catalogId": diag["catalogId"],
            "name": entry.get("name", ""),
            "approxNote": item["approx_note"],
        }

    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )
    written.append(".design/diagrams.json")

    # README.md — 整份重生（天然冪等）
    readme_entries = _generate_readme(dossier_abs, manifest)
    written.append("README.md")

    return {"written": written, "readme_entries": readme_entries}


# ---------------------------------------------------------------------------
# CLI 進入點
# ---------------------------------------------------------------------------


def _main(argv: list[str] | None = None) -> int:
    # Windows 主控台預設 cp950；強制 UTF-8 以免中文訊息亂碼
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="卷宗寫入器（C-05）")
    subparsers = parser.add_subparsers(dest="cmd")

    write_cmd = subparsers.add_parser("write", help="寫入卷宗")
    write_cmd.add_argument("--dossier", required=True, help="卷宗根目錄路徑")
    write_cmd.add_argument("--update", required=True, help="DossierUpdate JSON 檔路徑")
    write_cmd.add_argument("--catalog", default=None, help="catalog.json 路徑（預設 src/jarvis/data/catalog.json）")

    args = parser.parse_args(argv)

    if args.cmd != "write":
        parser.print_help()
        return 2

    # 讀取 update JSON
    try:
        update_data: dict = json.loads(
            Path(args.update).read_text(encoding="utf-8")
        )
    except (OSError, json.JSONDecodeError) as exc:
        print(f"錯誤：無法讀取 update 檔案 {args.update!r}：{exc}", file=sys.stderr)
        return 2

    # 執行寫入
    try:
        result = write_dossier(args.dossier, update_data, catalog_path=args.catalog)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (DossierWriteError, SchemaValidationError) as exc:
        print(f"驗證失敗：{exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        print(f"IO 錯誤：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(_main())
