"""C-12 質詰閘門（challenge gate）——決定性純函式。

ADR-5：盤問是閘門，不是連珠炮。
  - severity 決定是否盤問。
  - 一輪最多一條「如果…會怎樣」——超過就節流（throttle）。
  - 低風險不打擊士氣；中風險改走取捨問句。

CLI 用法：
    python src/jarvis/scripts/challenge_gate.py --severity low|medium|high
    python src/jarvis/scripts/challenge_gate.py --severity high --already-challenged

exit code：
    0  正常（結果以 JSON 輸出到 stdout）
    2  severity 非法
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# ─────────────────────────────────────────────────────────────────────────────
# 公開例外類別
# ─────────────────────────────────────────────────────────────────────────────

# 合法的 severity 值（寫死常數，可單元測試、可證偽）
_VALID_SEVERITIES: frozenset[str] = frozenset({"low", "medium", "high"})


class GateError(ValueError):
    """非法 severity 或其他閘門違規時拋出。

    繼承 ValueError 而非 Exception，讓呼叫端可以用
    ``except GateError`` 精確攔截，也可以用 ``except ValueError`` 寬捕。
    """


# ─────────────────────────────────────────────────────────────────────────────
# 核心純函式
# ─────────────────────────────────────────────────────────────────────────────


def should_challenge(
    severity: str,
    already_challenged_this_turn: bool = False,
) -> dict[str, object]:
    """決定本輪是否對使用者發起質詰（challenge）。

    這是決定性（deterministic）純函式：同樣輸入永遠得到同樣輸出，
    不讀任何外部狀態、不寫任何檔案、不呼叫 LLM。

    參數說明
    --------
    severity : str
        主張的風險等級，必須是 "low" / "medium" / "high" 三者之一（大小寫敏感）。
        不在此集合 → raise GateError（fail-closed：寧可報錯也不猜）。
    already_challenged_this_turn : bool
        本輪是否已對使用者提出過至少一條質詰。
        True 表示「已經問了一條」→ 節流：即使 high 也回 False
        （ADR-5：一輪最多一條，不變成連珠炮）。

    回傳
    ----
    dict 含兩個鍵：
      "challenge" : bool  — True 表示應發起質詰；False 表示跳過。
      "reason"    : str   — 白話說明本次決策的理由，方便 skill 在日誌或卷宗記錄。

    例外
    ----
    GateError
        severity 不在合法集合時拋出，讓呼叫端明確處理錯誤，不悄悄吞掉。
    """
    # ── Fail-closed 驗證：先檢查，再決策 ──────────────────────────────────────
    if severity not in _VALID_SEVERITIES:
        raise GateError(
            f"非法 severity 值：{severity!r}。"
            f"合法值為 {sorted(_VALID_SEVERITIES)}。"
        )

    # ── 規則一：low → 永不質詰 ─────────────────────────────────────────────────
    # 低風險主張的質詰價值低，強行發問反而打擊使用者士氣（ADR-5）。
    if severity == "low":
        return {
            "challenge": False,
            "reason": "低風險主張（low）不觸發質詰，以免打擊使用者士氣。",
        }

    # ── 規則二：medium → 改走取捨問句，不動用盤問 ─────────────────────────────
    # 中風險主張由「如果採用這個方向，會發生什麼後果？」這類取捨問句（trade-off question）
    # 處理；正式盤問（challenge）留給真正高風險的決策（ADR-5）。
    if severity == "medium":
        return {
            "challenge": False,
            "reason": (
                "中風險主張（medium）改用取捨問句（trade-off question）引導反思，"
                "不動用盤問閘門——盤問應保留給真正高風險的決策。"
            ),
        }

    # ── 規則三：high 且本輪尚未質詰 → 觸發 ────────────────────────────────────
    # 高風險主張（如金流、身份驗證）需要用「如果…會怎樣」來顯現潛在後果。
    if severity == "high" and not already_challenged_this_turn:
        return {
            "challenge": True,
            "reason": "高風險主張（high）且本輪尚未質詰，應提出一條白話「如果…會怎樣」。",
        }

    # ── 規則四：high 但本輪已質詰 → 節流 ────────────────────────────────────────
    # ADR-5：「一輪最多一條」——不讓盤問變連珠炮，守住副駕不奪權（Q3）。
    # severity == "high" and already_challenged_this_turn is True
    return {
        "challenge": False,
        "reason": (
            "高風險主張（high）但本輪已對使用者發起過質詰，"
            "節流（throttle）以守住「一輪最多一條」原則（ADR-5）。"
        ),
    }


# ─────────────────────────────────────────────────────────────────────────────
# CLI 進入點
# ─────────────────────────────────────────────────────────────────────────────


def _build_parser() -> argparse.ArgumentParser:
    """建立 CLI 解析器（獨立函式方便測試）。"""
    parser = argparse.ArgumentParser(
        description="C-12 質詰閘門：依 severity 決定是否發起質詰，輸出 JSON。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--severity",
        required=True,
        choices=sorted(_VALID_SEVERITIES),
        metavar="SEVERITY",
        help="主張的風險等級，必須是 low / medium / high 其中一個（大小寫敏感）。",
    )
    parser.add_argument(
        "--already-challenged",
        action="store_true",
        default=False,
        help="本輪是否已對使用者提出過質詰（節流用）。",
    )
    return parser


def main(argv: list[str] | None = None) -> None:
    """CLI 主函式。

    非法 severity：argparse 會在驗證 choices 時就 exit(2)，
    這與 should_challenge() 的 GateError 語意相同——
    兩條路都確保呼叫端收到清楚的錯誤訊號。
    """
    # 確保 stdout/stderr 以 utf-8 輸出（符合 CLI utf-8 reconfigure 規範）
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    parser = _build_parser()
    args = parser.parse_args(argv)

    # 呼叫純函式——argparse choices 已確保 severity 合法，此處不會 raise GateError。
    result = should_challenge(
        severity=args.severity,
        already_challenged_this_turn=args.already_challenged,
    )

    # 輸出 JSON（ensure_ascii=False 讓中文直接顯示，不轉 \uXXXX）
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
