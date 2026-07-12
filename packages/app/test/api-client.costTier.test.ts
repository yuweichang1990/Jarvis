// 費用三級告警與加檔幅度的純函式測試（決策 2026-07-12 cost-chip-parameters）：
// 邊界值（八成門檻、到頂）、fail-closed（exceeded／非法輸入一律亮紅）、決定性。
// 超限口徑（審查修正 2026-07-13）：紅燈只認 ApiClient 的 exceeded 旗標（嚴格大於上限
// 或估價失敗），比值只管黃燈門檻——小燈與引擎攔停永遠同步，不各算一套。
import { describe, expect, it } from "vitest";
import {
  assessCostTier,
  nextSoftLimitUSD,
  SOFT_LIMIT_STEP_USD,
  WARN_RATIO,
} from "../src/api-client/costTier";

describe("assessCostTier 三級告警（拍板：八成轉黃、到頂或估價失敗亮紅）", () => {
  it("低於八成 → ok（比值 0.79）", () => {
    expect(assessCostTier(7.9, 10, false)).toBe("ok");
  });

  it("恰好八成 → warn（比值 0.80，邊界含）", () => {
    expect(assessCostTier(8, 10, false)).toBe("warn");
  });

  it("恰好到頂但 exceeded 未翻（比值 1.0）→ warn：超限只認 ApiClient 的嚴格大於，引擎還沒攔停小燈就不搶先亮紅", () => {
    expect(assessCostTier(10, 10, false)).toBe("warn");
  });

  it("比值超過 1 但 exceeded 未翻（不同步的輸入）→ 仍以 exceeded 為唯一真相源 → warn", () => {
    expect(assessCostTier(10.1, 10, false)).toBe("warn");
  });

  it("到頂或超過且 exceeded 已翻 → over（正常超限路徑：兩個訊號一致時亮紅）", () => {
    expect(assessCostTier(10, 10, true)).toBe("over");
    expect(assessCostTier(10.1, 10, true)).toBe("over");
  });

  it("exceeded 為 true 一律 over（涵蓋估價失敗的 fail-closed 標記），花費再低也一樣", () => {
    expect(assessCostTier(0, 10, true)).toBe("over");
    expect(assessCostTier(0.01, 100, true)).toBe("over");
  });

  it("上限非正數 → over（fail-closed：護欄被設壞時寧可誤紅）", () => {
    expect(assessCostTier(1, 0, false)).toBe("over");
    expect(assessCostTier(1, -5, false)).toBe("over");
  });

  it("NaN／Infinity → over（fail-closed）", () => {
    expect(assessCostTier(Number.NaN, 10, false)).toBe("over");
    expect(assessCostTier(1, Number.NaN, false)).toBe("over");
    expect(assessCostTier(Number.POSITIVE_INFINITY, 10, false)).toBe("over");
    expect(assessCostTier(1, Number.POSITIVE_INFINITY, false)).toBe("over");
  });

  it("負花費（不可能的值）→ over（fail-closed）", () => {
    expect(assessCostTier(-0.01, 10, false)).toBe("over");
  });

  it("決定性：同輸入重複呼叫永遠同輸出", () => {
    for (let i = 0; i < 5; i += 1) {
      expect(assessCostTier(8.4, 10, false)).toBe("warn");
      expect(assessCostTier(0.42, 10, false)).toBe("ok");
    }
  });

  it("拍板常數如實外露：黃燈門檻 0.8", () => {
    expect(WARN_RATIO).toBe(0.8);
  });
});

describe("nextSoftLimitUSD 加檔幅度（拍板：固定一檔加 5 美元）", () => {
  it("10 → 15；15 → 20（每按一次晶片加一檔）", () => {
    expect(nextSoftLimitUSD(10)).toBe(15);
    expect(nextSoftLimitUSD(15)).toBe(20);
  });

  it("一檔就是 SOFT_LIMIT_STEP_USD＝5", () => {
    expect(SOFT_LIMIT_STEP_USD).toBe(5);
    expect(nextSoftLimitUSD(2.5)).toBe(2.5 + SOFT_LIMIT_STEP_USD);
  });

  it("現值不合法（0、負數、NaN）→ RangeError（fail-closed，不算垃圾上限）", () => {
    expect(() => nextSoftLimitUSD(0)).toThrow(RangeError);
    expect(() => nextSoftLimitUSD(-1)).toThrow(RangeError);
    expect(() => nextSoftLimitUSD(Number.NaN)).toThrow(RangeError);
  });
});
