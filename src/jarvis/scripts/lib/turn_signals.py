"""D7 逐輪感知訊號的追加邏輯（純函式，無 I/O）。

在講什麼：技能形態每輪由感知層（宿主 LLM）估出三軸成熟度與階段判定，
過去只把「最新值」存進 session.json，聊完只剩最終落點，golden set 重放
因此比不了逐輪走勢。本模組負責在 session 落盤前把當輪訊號快照追加進
turnSignals 陣列（輪次序號、phase、三軸分數、選填 intentCategory），
讓逐輪基準隨對談自然累積。

紀律：
- 不可變風格——一律回傳新物件（deep copy），絕不就地修改輸入。
- 本模組只組物件不驗證；組完的 session 由呼叫端（dossier.write_dossier）
  過 session schema，驗不過整筆拒絕（fail-closed）。
- turn 是「訊號第幾次變化並落盤」的單調遞增序號（從 1 起算），不保證與
  對話輪次一對一：連續相同的訊號重複落盤只記一筆（冪等、抗重試灌水），
  同一輪內訊號變兩次則會有兩筆（schema 描述同此口徑）。
"""
from __future__ import annotations

import copy
from typing import Any

# 快照要抄的欄位：必帶 phase 與 axisMaturity，intentCategory 有才帶。
# incoming 缺必帶欄位時不硬塞——快照同樣缺，交給後續 schema 驗證把關。
_SNAPSHOT_KEYS = ("phase", "axisMaturity", "intentCategory")


def _snapshot_signal(session: dict[str, Any], turn: int) -> dict[str, Any]:
    """從 session 抄出當輪訊號快照（新物件）；turn 由呼叫端給定。"""
    signal: dict[str, Any] = {"turn": turn}
    for key in _SNAPSHOT_KEYS:
        if key in session:
            signal[key] = copy.deepcopy(session[key])
    return signal


def _next_turn(history: list[Any]) -> int:
    """下一筆快照的序號：接續最後一筆的 turn＋1；拿不到合法 turn 時退回筆數＋1。

    為什麼不用筆數＋1：重建路徑（呼叫端自帶 turnSignals）允許不連續的
    軌跡（例如 [5, 6]），用筆數算會倒退撞號（算出 3），schema 沒有單調性
    約束擋不住，golden replay 按 turn 排序就錯亂；接續最後一筆才保住
    「單調遞增」的口徑。最後一筆不是物件或 turn 不合規（非正整數）時，
    本函式只保證不炸、退回筆數＋1——這種壞軌跡交給呼叫端的 schema 驗證
    與丟棄重來機制處理。
    """
    if history:
        last = history[-1]
        if isinstance(last, dict):
            last_turn = last.get("turn")
            if (
                isinstance(last_turn, int)
                and not isinstance(last_turn, bool)
                and last_turn >= 1
            ):
                return last_turn + 1
    return len(history) + 1


def merge_turn_signals(
    incoming_session: dict[str, Any],
    previous_session: dict[str, Any] | None,
) -> dict[str, Any]:
    """回傳「帶著累積後 turnSignals」的新 session 物件（輸入一律不動）。

    規則：
    - incoming 自帶 turnSignals → 尊重呼叫端（重放或遷移會整份重建軌跡），
      原樣（deep copy）回傳、不再追加。
    - 否則取舊 session 的 turnSignals（沒有或舊檔不可信就從空清單起），
      在尾端追加一筆當輪快照，序號＝最後一筆的 turn＋1（軌跡可能不連續，
      接續最後一筆才不會倒退撞號；細節見 _next_turn）。
    - 連續相同不重記：新快照與最後一筆內容相同（序號除外）→ 不追加，
      讓「同一 update 重跑」保持冪等，重試或同輪重複落盤不會灌水。
    """
    merged = copy.deepcopy(incoming_session)
    if "turnSignals" in merged:
        return merged

    history_raw = (previous_session or {}).get("turnSignals")
    history: list[Any] = (
        copy.deepcopy(history_raw) if isinstance(history_raw, list) else []
    )
    candidate = _snapshot_signal(incoming_session, turn=_next_turn(history))
    if not history or _without_turn(history[-1]) != _without_turn(candidate):
        history.append(candidate)
    merged["turnSignals"] = history
    return merged


def _without_turn(signal: Any) -> Any:
    """比對用：去掉序號後的訊號內容（非 dict 原樣回傳，交給 schema 把關）。"""
    if not isinstance(signal, dict):
        return signal
    return {k: v for k, v in signal.items() if k != "turn"}
