// ChallengeGate（質詰閘門）——直譯自 src/jarvis/challenge_gate.py（ADR-5：盤問是閘門，不是連珠炮）。
//
// 零 IO 純函式：低風險不質詰、中風險改走取捨問句、高風險且本輪尚未質詰過才放行、一輪至多一條（節流）。
// challengeConsent（本場概括同意）與已讀不回即撤銷的狀態不在本函式內管理——由引擎持有並讀寫 session.json
// （見 docs/devplan-app-v1/03-interfaces.md §3.3）。

const VALID_SEVERITIES = ["low", "medium", "high"] as const;
type Severity = (typeof VALID_SEVERITIES)[number];

export interface ChallengeDecision {
  challenge: boolean;
  reason: string;
}

// 非法 severity 或其他閘門違規時拋出。
// 引擎方向約定：接住 GateError 時本輪一律不質詰（往保守方向退），此約定由呼叫端（引擎）落實，
// 不是本函式的行為——本函式只負責 fail-closed 地拋出。
export class GateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GateError";
  }
}

function isValidSeverity(value: string): value is Severity {
  return (VALID_SEVERITIES as readonly string[]).includes(value);
}

/**
 * 決定本輪是否對使用者發起質詰（challenge）。
 *
 * 型別宣告雖限定為三值聯集，但執行期仍檢查——呼叫端資料可能來自尚未過 schema 驗證的來源
 * （例如 JSON.parse 後的感知訊號），型別系統無法在執行期擋下非法值，比照 Python 版 fail-closed 精神。
 */
export function shouldChallenge(
  severity: Severity,
  alreadyChallengedThisTurn: boolean = false,
): ChallengeDecision {
  // ── Fail-closed 驗證：先檢查，再決策 ──────────────────────────────────────
  if (!isValidSeverity(severity)) {
    throw new GateError(
      `非法 severity 值：${JSON.stringify(severity)}。合法值為 ${JSON.stringify([...VALID_SEVERITIES].sort())}。`,
    );
  }

  // ── 規則一：low → 永不質詰 ─────────────────────────────────────────────
  if (severity === "low") {
    return {
      challenge: false,
      reason: "低風險主張（low）不觸發質詰，以免打擊使用者士氣。",
    };
  }

  // ── 規則二：medium → 改走取捨問句，不動用盤問 ─────────────────────────
  if (severity === "medium") {
    return {
      challenge: false,
      reason:
        "中風險主張（medium）改用取捨問句（trade-off question）引導反思，" +
        "不動用盤問閘門——盤問應保留給真正高風險的決策。",
    };
  }

  // ── 規則三：high 且本輪尚未質詰 → 觸發 ─────────────────────────────────
  if (severity === "high" && !alreadyChallengedThisTurn) {
    return {
      challenge: true,
      reason: "高風險主張（high）且本輪尚未質詰，應提出一條白話「如果…會怎樣」。",
    };
  }

  // ── 規則四：high 但本輪已質詰 → 節流 ───────────────────────────────────
  // severity === "high" && alreadyChallengedThisTurn === true
  return {
    challenge: false,
    reason:
      "高風險主張（high）但本輪已對使用者發起過質詰，" +
      "節流（throttle）以守住「一輪最多一條」原則（ADR-5）。",
  };
}
