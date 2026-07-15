"""卷宗寫入器（C-05 ＋ C-11 ＋ C-13）。

照 spec/08 §8.2 的卷宗佈局寫檔——intent.md、diagrams/*.mmd、
README.md 索引、.design/session.json（經 C-01 schema 驗證後才落盤）。
只在卷宗目錄內寫（約束 O-1）；所有驗證先行、後才落盤（fail-closed）。

C-11 擴充：DossierUpdate 新增選填 "cards"（Card 陣列）與 "contradictions"
（矛盾點名陣列）；提供時在 intent.md 末尾附加三類卡片固定區塊與矛盾區塊。
cards 與 contradictions 都沒給時，行為與 C-05 原版完全相同（回歸安全）。

2026-07-04 易用性修正（快贏 C）：
- 防呆：既有 intent.md 的敘事段（固定卡片區塊之前的自由文字）非空時，
  update 帶了 cards/contradictions 卻沒帶 intent_md → 整筆拒絕，
  因為重新渲染會把敘事段默默清空（fail-closed 勝過默默丟資料）。
- contradictions 單獨帶（沒有 cards）也會渲染矛盾區塊（過去會被整段略過）。

C-13 擴充：DossierUpdate 新增選填 "decisions"（決定與取捨陣列）與
"openChallenges"（質詰陣列）；update 帶 architecture_md 時，
architecture.md 自動附加「## 決定與取捨」與「## 未回應質詰」兩節
（永遠誠實佔位）；有 answered=true 時另加「## 已回應質詰」節。

CLI 用法：
    python src/jarvis/scripts/dossier.py write \\
        --dossier <dir> --update <update.json> [--catalog <path>]
    成功 exit 0，stdout 為 WriteReport JSON；
    驗證失敗 exit 2，stderr 說明原因。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

from lib.schema import SchemaValidationError, validate
from lib.asset_paths import find_assets_dir
from lib.turn_signals import merge_turn_signals


class DossierWriteError(Exception):
    """卷宗寫入被拒絕；訊息說明原因（路徑逃逸、approxNote 缺失、catalogId 不存在等）。"""


# 預設 catalog 路徑：assets/catalog.json（T-04 起兩形態共用資產搬到 assets/，
# 相對層數隨執行位置而異，用 find_assets_dir 往上搜尋，不寫死層數）
_DEFAULT_CATALOG = find_assets_dir(Path(__file__).resolve().parent) / "catalog.json"


# ---------------------------------------------------------------------------
# 內部工具函式（部分作為模組層級函式，以便測試時 monkeypatch）
# ---------------------------------------------------------------------------


def _load_catalog_by_id(catalog_path: Path) -> dict[str, dict]:
    """載入並以 catalog schema 驗證圖目錄，回傳以 id 為鍵的字典。

    catalog_path 不存在、JSON 格式錯誤、schema 不符 → 各自拋出對應例外；
    呼叫端（write_dossier）負責包裝成適當的 DossierWriteError。
    utf-8-sig：--catalog 也是 CLI 讀檔參數，同樣要容忍 PowerShell 的 BOM。
    """
    raw: Any = json.loads(catalog_path.read_text(encoding="utf-8-sig"))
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


def _read_previous_session(dossier_abs: Path) -> dict | None:
    """讀既有 .design/session.json 供逐輪訊號續接（D7）。

    檔案不存在、讀不到（含編碼壞掉——例如被 PowerShell 5.1 的 Out-File
    以預設 UTF-16 重存）或內容不是合法 JSON 物件 → 回 None：壞檔上沒有
    可信的歷史可續，軌跡從頭累積——與 SKILL.md 開場對壞檔「改名重來」的
    復原行為一致，不因記軌跡這件事擋住合法的新狀態落盤。
    utf-8-sig：與 _load_catalog_by_id 同理，容忍 PowerShell 存檔常見的
    BOM——內容其實完好時續接歷史，不誤判成壞檔把軌跡丟掉。
    """
    path = dossier_abs / ".design" / "session.json"
    if not path.is_file():
        return None
    try:
        obj: Any = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    return obj if isinstance(obj, dict) else None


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


def _validate_cards(cards: list) -> list:
    """逐張驗證卡片（validate(obj, "card")），回傳 deep-copy 清單。

    任何一張不合法 → 立即 raise SchemaValidationError（fail-closed）。
    """
    result: list[dict] = []
    for i, card in enumerate(cards):
        try:
            result.append(validate(card, "card"))
        except SchemaValidationError as exc:
            raise SchemaValidationError(f"cards[{i}]: {exc}") from exc
    return result


# 合法的矛盾 axis 值（與 session.schema.json $defs.contradiction 一致）
_VALID_CONTRADICTION_AXES = frozenset({"problemAndAudience", "userFlow", "businessValue"})
# contradiction 允許的鍵集（additionalProperties=false 精神）
_CONTRADICTION_ALLOWED_KEYS = frozenset({"description", "resolved", "axis"})


def _validate_contradictions(contradictions: list) -> list:
    """自行結構驗證 contradictions（沿用 session schema 的形狀）。

    合法條目：{description: str(非空), resolved: bool, axis?: 列舉值}
    任何一條違規 → raise DossierWriteError（fail-closed）。
    回傳 deep-copy 後的清單。
    """
    import copy

    result: list[dict] = []
    for i, c in enumerate(contradictions):
        if not isinstance(c, dict):
            raise DossierWriteError(f"contradictions[{i}] 必須是物件（dict）")

        # description 必填、非空字串
        desc = c.get("description")
        if not isinstance(desc, str) or not desc.strip():
            raise DossierWriteError(
                f"contradictions[{i}].description 必須是非空字串"
            )

        # resolved 必填、布林值
        resolved = c.get("resolved")
        if "resolved" not in c or not isinstance(resolved, bool):
            raise DossierWriteError(
                f"contradictions[{i}].resolved 必須是布林值（true/false）"
            )

        # axis 選填、但值必須在允許清單中
        if "axis" in c and c["axis"] not in _VALID_CONTRADICTION_AXES:
            raise DossierWriteError(
                f"contradictions[{i}].axis 非法值：{c['axis']!r}；"
                f"可用：{', '.join(sorted(_VALID_CONTRADICTION_AXES))}"
            )

        # additionalProperties=false 精神：拒絕未知欄位
        extra = set(c.keys()) - _CONTRADICTION_ALLOWED_KEYS
        if extra:
            raise DossierWriteError(
                f"contradictions[{i}] 含未知欄位：{', '.join(sorted(extra))}"
            )

        result.append(copy.deepcopy(c))
    return result


# 合法的 openChallenges severity 值
_VALID_SEVERITY = frozenset({"low", "medium", "high"})


def _validate_decisions(decisions: list) -> list:
    """驗證 decisions 列表，每條需有非空 title 和 tradeoff（fail-closed）。

    合法條目：{title: str(非空), tradeoff: str(非空)}
    任何一條違規 → raise DossierWriteError，回傳 deep-copy 後的清單。
    """
    import copy

    result: list[dict] = []
    for i, d in enumerate(decisions):
        if not isinstance(d, dict):
            raise DossierWriteError(f"decisions[{i}] 必須是物件（dict）")

        title = d.get("title")
        if not isinstance(title, str) or not title.strip():
            raise DossierWriteError(
                f"decisions[{i}].title 必須是非空字串"
            )

        tradeoff = d.get("tradeoff")
        if not isinstance(tradeoff, str) or not tradeoff.strip():
            raise DossierWriteError(
                f"decisions[{i}].tradeoff 必須是非空字串"
            )

        result.append(copy.deepcopy(d))
    return result


def _validate_open_challenges(challenges: list) -> list:
    """驗證 openChallenges 列表（fail-closed）。

    合法條目：{angle: str, severity: low|medium|high, answered: bool, userResponse?: str}
    severity 非法值 → raise DossierWriteError（整筆拒絕）。
    回傳 deep-copy 後的清單。
    """
    import copy

    result: list[dict] = []
    for i, c in enumerate(challenges):
        if not isinstance(c, dict):
            raise DossierWriteError(f"openChallenges[{i}] 必須是物件（dict）")

        angle = c.get("angle")
        if not isinstance(angle, str):
            raise DossierWriteError(
                f"openChallenges[{i}].angle 必須是字串"
            )

        severity = c.get("severity")
        if severity not in _VALID_SEVERITY:
            raise DossierWriteError(
                f"openChallenges[{i}].severity 非法值：{severity!r}；"
                f"可用：low, medium, high"
            )

        if "answered" not in c or not isinstance(c.get("answered"), bool):
            raise DossierWriteError(
                f"openChallenges[{i}].answered 必須是布林值（true/false）"
            )

        result.append(copy.deepcopy(c))
    return result


def _render_architecture_md(
    arch_md_text: str | None,
    decisions: list,
    open_challenges: list,
) -> str:
    """渲染 architecture.md：自由文字 ＋ 決定與取捨 ＋ 未回應質詰 ＋ 已回應質詰（有時）。

    設計原則（冪等、確定性）：
    - 純函式：同樣輸入 → 同樣輸出，每次從頭生成，不累積。
    - 「## 決定與取捨」與「## 未回應質詰」永遠存在（誠實佔位）。
    - 「## 已回應質詰」只在有 answered=true 的質詰時出現。
    - 語氣中性，不當徽章、不指責。
    """
    chunks: list[str] = []

    # ① 自由文字（architecture_md 原文）
    if arch_md_text:
        chunks.append(arch_md_text.rstrip())

    # ② ## 決定與取捨（永遠存在）
    dec_lines: list[str] = ["## 決定與取捨"]
    if decisions:
        for d in decisions:
            dec_lines.append(f"- **{d['title']}**：{d['tradeoff']}")
    else:
        dec_lines.append("（尚無）")
    chunks.append("\n".join(dec_lines))

    # ③ ## 未回應質詰（永遠存在）
    unanswered = [c for c in open_challenges if not c.get("answered", False)]
    unchall_lines: list[str] = ["## 未回應質詰"]
    if unanswered:
        for c in unanswered:
            unchall_lines.append(f"- {c['angle']}（嚴重度：{c['severity']}）")
    else:
        unchall_lines.append("（目前沒有）")
    chunks.append("\n".join(unchall_lines))

    # ④ ## 已回應質詰（只在有 answered=true 時出現）
    answered = [c for c in open_challenges if c.get("answered", False)]
    if answered:
        ans_lines: list[str] = ["## 已回應質詰"]
        for c in answered:
            user_response: str = c.get("userResponse", "")
            if user_response:
                ans_lines.append(f"- {c['angle']}：{user_response}")
            else:
                ans_lines.append(f"- {c['angle']}")
        chunks.append("\n".join(ans_lines))

    return "\n\n".join(chunks)


# intent.md 渲染層產生的固定區塊標題；「敘事段」＝第一個固定區塊之前的自由文字
_INTENT_FIXED_HEADER_RE = re.compile(
    r"^## (?:意圖卡|流程卡|價值假設卡|矛盾（點名紀錄）)[ \t]*$", re.MULTILINE
)


def _existing_intent_narrative(dossier_abs: Path) -> str:
    """讀出既有 intent.md 的敘事段（固定卡片區塊之前的自由文字），去除前後空白。

    - 檔案不存在 → 回傳空字串（沒有敘事可保護）。
    - 檔案存在但讀不到 → raise DossierWriteError（fail-closed：
      無法確認會不會清掉資料時，寧可整筆拒絕）。
    """
    intent_path = dossier_abs / "intent.md"
    if not intent_path.exists():
        return ""
    try:
        content = intent_path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise DossierWriteError(
            f"既有 intent.md 無法讀取（{exc}），"
            f"不能確認敘事段是否會被清空，整筆 update 拒絕（fail-closed）"
        ) from exc
    match = _INTENT_FIXED_HEADER_RE.search(content)
    narrative = content[: match.start()] if match else content
    return narrative.strip()


# 卡片狀態的中文標籤對照
_STATUS_LABELS: dict[str, str] = {"assumption": "假設", "validated": "已驗證"}


def _render_intent_md(
    intent_md_text: str | None,
    cards: list,
    contradictions: list | None,
) -> str:
    """渲染 intent.md：自由文字 ＋ 三類卡片固定區塊 ＋ 矛盾區塊（選填）。

    設計原則（冪等、確定性）：
    - 純函式：同樣輸入 → 同樣輸出，每次從頭生成，不累積。
    - 區塊順序固定：意圖卡→流程卡→價值假設卡→矛盾（點名紀錄）。
    - 矛盾區塊只在 contradictions 非 None 且非空時出現。
    """
    chunks: list[str] = []

    # ① 自由文字（intent_md 原文）
    if intent_md_text:
        chunks.append(intent_md_text.rstrip())

    # ② 三類卡片固定區塊
    sections = [
        ("intent", "## 意圖卡"),
        ("flow", "## 流程卡"),
        ("value", "## 價值假設卡"),
    ]
    for card_type, header in sections:
        lines: list[str] = [header]
        for card in cards:
            if card.get("type") != card_type:
                continue
            title = card["title"]
            body = card.get("body", "")
            line = f"- **{title}**"
            if body:
                line += f"：{body}"

            # 價值卡：加「（狀態：假設｜已驗證）」，選填再加「（怎麼驗：...）」（FR-34）
            if card_type == "value":
                status_key = card.get("status", "assumption")
                label = _STATUS_LABELS.get(status_key, status_key)
                line += f"（狀態：{label}）"
                how_to_verify = card.get("howToVerify")
                if how_to_verify:
                    line += f"（怎麼驗：{how_to_verify}）"

            # 流程卡：選填加「（成了的樣子：...）」——承載能力塊的驗收錨點（FR-35）
            if card_type == "flow":
                done_looks_like = card.get("doneLooksLike")
                if done_looks_like:
                    line += f"（成了的樣子：{done_looks_like}）"

            # unresolvedFields：加「（待釐清：欄位1、欄位2）」
            unresolved: list[str] = card.get("unresolvedFields", [])
            if unresolved:
                line += f"（待釐清：{'、'.join(unresolved)}）"

            lines.append(line)
        chunks.append("\n".join(lines))

    # ③ 矛盾區塊（有 contradictions 才加）
    if contradictions:
        lines = ["## 矛盾（點名紀錄）"]
        for c in contradictions:
            desc = c["description"]
            mark = "（已解）" if c.get("resolved") else ""
            lines.append(f"- {desc}{mark}")
        chunks.append("\n".join(lines))

    return "\n\n".join(chunks)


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
      intent_md?        → intent.md 自由文字（str）
      architecture_md?  → architecture.md 自由文字（str）；提供時自動附加兩個固定節
      session?          → SessionState dict（先 validate("session")；D7 起落盤前自動把
                          當輪訊號快照追加進 turnSignals——呼叫端自帶 turnSignals 則原樣
                          尊重——併完再驗一次才寫 .design/session.json；舊檔軌跡被手改壞
                          時比照壞 JSON：丟棄舊軌跡從頭累積，不擋合法的新狀態落盤）
      diagrams?         → [{catalogId, file, mermaid, approxNote?}]
      cards?            → [Card]；提供時在 intent.md 末尾附三類卡片固定區塊
      contradictions?   → [{description, resolved, axis?}]；提供時附矛盾點名區塊
                          （單獨帶、沒有 cards 也會渲染）
      decisions?        → [{title: str, tradeoff: str}]；渲染進 architecture.md
      openChallenges?   → [{angle: str, severity: low|medium|high, answered: bool,
                            userResponse?: str}]；渲染進 architecture.md

    行為（fail-closed）：
      1. 全部驗證先行（cards、contradictions、decisions、openChallenges、
         路徑安全、catalogId、approxNote、session schema）
      2. 所有驗證通過後才開始落盤——不落盤半套
      3. 維護 .design/diagrams.json 清單；README.md 每次整份重生（天然冪等）
      4. cards 與 contradictions 都沒給時，intent.md 行為與 C-05 原版完全相同（回歸安全）
      5. architecture_md 提供時，architecture.md = 自由文字 ＋ 兩個固定節（誠實佔位）
      6. 防呆：既有 intent.md 敘事段非空時，帶 cards/contradictions 卻沒帶
         intent_md（intent.md 是整份重寫）→ raise DossierWriteError，不落盤

    回傳 WriteReport = {"written": [相對路徑...], "readme_entries": int}。
    """
    dossier_abs = Path(dossier_path).resolve()
    diagrams: list[dict] = update.get("diagrams") or []

    # ── Phase 1：全部驗證（不寫任何檔案）──────────────────────────────────

    # 1a. 驗證卡片（C-11）：逐張 validate(obj, "card")
    cards_provided = "cards" in update
    validated_cards: list[dict] = []
    if cards_provided:
        raw_cards: list = update.get("cards") or []
        validated_cards = _validate_cards(raw_cards)

    # 1b. 驗證矛盾點名（C-11）：自行結構驗證
    contradictions_provided = "contradictions" in update
    validated_contradictions: list[dict] = []
    if contradictions_provided:
        raw_contras: list = update.get("contradictions") or []
        validated_contradictions = _validate_contradictions(raw_contras)

    # 1b-2. 防呆（2026-07-04 易用性修正）：帶 cards/contradictions 會觸發
    #        intent.md 整份重新渲染；若這時沒帶 intent_md（或只帶空白字串），
    #        既有的敘事段會被默默清空。既有敘事非空 → 整筆拒絕（fail-closed）。
    raw_intent_md = update.get("intent_md")
    intent_md_effectively_missing = not (
        isinstance(raw_intent_md, str) and raw_intent_md.strip()
    )
    if (cards_provided or contradictions_provided) and intent_md_effectively_missing:
        if _existing_intent_narrative(dossier_abs):
            raise DossierWriteError(
                "本次 update 帶了 cards/contradictions 但沒帶 intent_md，"
                "會把既有 intent.md 的敘事段默默清空；"
                "intent_md 是整份重寫，請帶完整內容（含原敘事段）再送一次"
            )

    # 1c. 驗證 decisions（C-13）：每條需有非空 title 和 tradeoff
    raw_decisions: list = update.get("decisions") or []
    validated_decisions: list[dict] = _validate_decisions(raw_decisions)

    # 1d. 驗證 openChallenges（C-13）：severity 只允許 low|medium|high
    raw_challenges: list = update.get("openChallenges") or []
    validated_challenges: list[dict] = _validate_open_challenges(raw_challenges)

    # 1e. 解析 catalog 路徑並載入（只在有圖的情況下需要）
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

    # 1f. 驗證圖表路徑安全、catalogId 存在、approxNote、session schema
    validated_diagrams = _validate_all(update, dossier_abs, catalog_by_id)

    # 1g. D7 逐輪訊號：session 落盤前先併入既有軌跡（讀舊檔＋追加一筆快照，
    #     不可變風格——組新物件、稍後整份重寫），併完再過一次 session schema。
    #     驗不過時分兩種情況（golden-replay-notes §8）：
    #     - 壞的是舊檔上被手改壞的 turnSignals → 比照壞 JSON 的待遇，丟棄舊
    #       軌跡、從頭累積（不因記軌跡這件事擋住合法的新狀態落盤、永不自癒）
    #     - 丟棄舊軌跡重驗仍不過 → 壞的是本輪 update 本身，整筆拒絕（fail-closed）
    merged_session: dict | None = None
    if update.get("session") is not None:
        previous_session = _read_previous_session(dossier_abs)
        merged_session = merge_turn_signals(update["session"], previous_session)
        try:
            validate(merged_session, "session")  # 失敗 raise SchemaValidationError
        except SchemaValidationError:
            if previous_session is None:
                raise  # 沒有舊軌跡可歸咎，就是本輪 update 不合法
            merged_session = merge_turn_signals(update["session"], None)
            validate(merged_session, "session")  # 新快照照常驗證，仍不過就整筆拒絕

    # ── Phase 2：驗證全部通過，開始落盤 ──────────────────────────────────
    written: list[str] = []

    # 建立骨架目錄
    (dossier_abs / "diagrams").mkdir(parents=True, exist_ok=True)
    (dossier_abs / ".design").mkdir(parents=True, exist_ok=True)

    # intent.md
    #   - 有 cards 或 contradictions → 渲染：自由文字 ＋ 固定卡片區塊（＋矛盾區塊）
    #     （contradictions 單獨帶也要渲染，不再被略過——2026-07-04 易用性修正）
    #   - 兩者都沒有 → 舊行為：直接寫 intent_md 文字
    intent_md_text: str | None = update.get("intent_md")
    if cards_provided or contradictions_provided:
        contras_for_render = validated_contradictions if contradictions_provided else None
        rendered = _render_intent_md(intent_md_text, validated_cards, contras_for_render)
        (dossier_abs / "intent.md").write_text(rendered, encoding="utf-8")
        written.append("intent.md")
    elif intent_md_text is not None:
        (dossier_abs / "intent.md").write_text(intent_md_text, encoding="utf-8")
        written.append("intent.md")

    # architecture.md（C-13）
    # 自由文字 ＋「## 決定與取捨」＋「## 未回應質詰」（永遠誠實佔位）
    # ＋「## 已回應質詰」（有 answered=true 時才出現）
    arch_md_text: str | None = update.get("architecture_md")
    if arch_md_text is not None:
        rendered_arch = _render_architecture_md(
            arch_md_text, validated_decisions, validated_challenges
        )
        (dossier_abs / "architecture.md").write_text(rendered_arch, encoding="utf-8")
        written.append("architecture.md")

    # 圖檔（diagrams/*.mmd 等）
    for item in validated_diagrams:
        diag = item["diag"]
        file_rel: str = diag["file"]
        file_abs = dossier_abs / file_rel
        file_abs.parent.mkdir(parents=True, exist_ok=True)
        file_abs.write_text(diag["mermaid"], encoding="utf-8")
        written.append(file_rel)

    # .design/session.json（寫的是 1g 併好逐輪訊號的版本，非 update 原件）
    if merged_session is not None:
        session_path = dossier_abs / ".design" / "session.json"
        session_path.write_text(
            json.dumps(merged_session, ensure_ascii=False, indent=2),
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
    write_cmd.add_argument("--catalog", default=None, help="catalog.json 路徑（預設 assets/catalog.json）")

    args = parser.parse_args(argv)

    if args.cmd != "write":
        parser.print_help()
        return 2

    # 讀取 update JSON（utf-8-sig：剝掉 PowerShell 存檔常見的 BOM，
    # 否則 json.loads 直接炸——Windows 編碼鏈掃蕩，易用性場次 6 #4）
    try:
        update_data: dict = json.loads(
            Path(args.update).read_text(encoding="utf-8-sig")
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
