import { describe, expect, it } from "vitest";
import { GateError, shouldChallenge } from "../src/challengeGate";

// ChallengeGate Vitest 案例——逐條平移自 tests/test_challenge_gate.py（src/jarvis/challenge_gate.py 的
// pytest 測資）。describe 區塊對應 Python 的 test class，註解標注對應的 pytest 測試名。
//
// 未平移的部分：Python 版 TestCLI（10 條）測的是獨立 CLI 腳本（argparse、subprocess、exit code），
// 但 03-interfaces.md §3.3 與 02-components.md §3.4 都把 TS 版定義為「零 IO 純函式」，沒有 CLI 介面，
// 故 TestCLI 不適用，未平移（詳見任務回報的差異說明）。

describe("shouldChallenge - low severity（對應 TestShouldChallengeLow）", () => {
  // pytest: test_low_returns_false
  it("severity=low 回傳 challenge=false", () => {
    const result = shouldChallenge("low");
    expect(result.challenge).toBe(false);
  });

  // pytest: test_low_has_reason
  it("回傳值含非空字串的 reason", () => {
    const result = shouldChallenge("low");
    expect(typeof result.reason).toBe("string");
    expect(result.reason.length).toBeGreaterThan(0);
  });

  // pytest: test_low_already_challenged_still_false
  it("alreadyChallengedThisTurn 不影響 low 的結果", () => {
    const result = shouldChallenge("low", true);
    expect(result.challenge).toBe(false);
  });
});

describe("shouldChallenge - medium severity（對應 TestShouldChallengeMedium）", () => {
  // pytest: test_medium_returns_false
  it("severity=medium 回傳 challenge=false", () => {
    const result = shouldChallenge("medium");
    expect(result.challenge).toBe(false);
  });

  // pytest: test_medium_reason_nonempty
  it("medium 的 reason 必須非空", () => {
    const result = shouldChallenge("medium");
    expect(result.reason.trim()).not.toBe("");
  });

  // pytest: test_medium_already_challenged_still_false
  it("alreadyChallengedThisTurn 不影響 medium 的結果", () => {
    const result = shouldChallenge("medium", true);
    expect(result.challenge).toBe(false);
  });
});

describe("shouldChallenge - high severity（對應 TestShouldChallengeHigh）", () => {
  // pytest: test_high_returns_true
  it("severity=high 且未節流 回傳 challenge=true", () => {
    const result = shouldChallenge("high");
    expect(result.challenge).toBe(true);
  });

  // pytest: test_high_has_reason
  it("回傳值含 reason 欄位", () => {
    const result = shouldChallenge("high");
    expect(typeof result.reason).toBe("string");
  });

  // pytest: test_high_already_challenged_throttled
  it("severity=high 加 alreadyChallengedThisTurn=true 回傳 challenge=false（節流）", () => {
    const result = shouldChallenge("high", true);
    expect(result.challenge).toBe(false);
  });

  // pytest: test_high_throttle_reason_nonempty
  it("被節流時 reason 也必須非空", () => {
    const result = shouldChallenge("high", true);
    expect(result.reason.trim()).not.toBe("");
  });
});

describe("shouldChallenge - invalid severity fail-closed（對應 TestInvalidSeverity）", () => {
  // pytest: test_invalid_raises_gate_error（8 個 parametrize 值逐條核對）
  const badValues = ["critical", "HIGH", "Low", "", "urgent", "none", "  ", "0"];

  it.each(badValues)("非法 severity %j 會丟出 GateError", (badValue) => {
    expect(() => shouldChallenge(badValue as unknown as "low")).toThrow(GateError);
  });

  // pytest: test_invalid_does_not_return_value
  it("非法輸入不會悄悄回傳預設值（如 false）來掩蓋錯誤", () => {
    expect(() => shouldChallenge("bogus" as unknown as "low")).toThrow(GateError);
  });
});

describe("shouldChallenge - determinism（對應 TestDeterminism）", () => {
  // pytest: test_same_input_same_output（6 個 parametrize 組合逐條核對）
  const combos: Array<["low" | "medium" | "high", boolean]> = [
    ["low", false],
    ["low", true],
    ["medium", false],
    ["medium", true],
    ["high", false],
    ["high", true],
  ];

  it.each(combos)("同輸入 severity=%s alreadyChallengedThisTurn=%s 兩次呼叫結果相等", (severity, already) => {
    const first = shouldChallenge(severity, already);
    const second = shouldChallenge(severity, already);
    expect(first).toEqual(second);
  });
});

describe("shouldChallenge - 引擎方向約定（新增，非 Python 移植）", () => {
  // 03-interfaces.md §3.3：「引擎接住 GateError 時本輪一律不質詰（往保守方向退）」。
  // Python 版沒有這條測試（該約定是給 TS 引擎的呼叫端規範），此處補上，驗證典型的引擎接法：
  // try/catch 住 GateError 之後，引擎應把本輪 challenge 視為 false，不讓例外往上炸穿。
  it("引擎接住 GateError 後應把本輪質詰視為不放行", () => {
    function engineDecide(rawSeverity: string, alreadyChallengedThisTurn: boolean): boolean {
      try {
        const decision = shouldChallenge(rawSeverity as "low" | "medium" | "high", alreadyChallengedThisTurn);
        return decision.challenge;
      } catch (err) {
        if (err instanceof GateError) {
          // 引擎方向約定：接住即不質詰，不重丟、不讓上層炸穿。
          return false;
        }
        throw err;
      }
    }

    expect(engineDecide("not-a-real-severity", false)).toBe(false);
  });

  it("GateError 是 Error 的子類別，可被 instanceof 精確攔截", () => {
    try {
      shouldChallenge("nonsense" as unknown as "low");
      expect.fail("應該要丟出 GateError");
    } catch (err) {
      expect(err).toBeInstanceOf(GateError);
      expect(err).toBeInstanceOf(Error);
    }
  });
});
