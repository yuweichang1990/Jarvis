// T-27：上滑取消的判定純函式——按住途中往上滑超過門檻即取消（通用即時通訊慣例，
// 05-flows §3.f）。判定表逐格測：方向、門檻邊界、向下滑不取消。
import { describe, expect, it } from "vitest";
import { isSwipeCancel, SWIPE_CANCEL_THRESHOLD_PX } from "../../src/voice/swipeCancel";

describe("isSwipeCancel（上滑取消判定）", () => {
  it.each([
    // [startY, currentY, expected, 說明]
    [500, 500 - SWIPE_CANCEL_THRESHOLD_PX - 1, true, "上滑超過門檻 → 取消"],
    [500, 500 - SWIPE_CANCEL_THRESHOLD_PX, false, "恰在門檻上（未超過）→ 不取消"],
    [500, 480, false, "小幅上滑（手抖）→ 不取消"],
    [500, 500, false, "原地不動 → 不取消"],
    [500, 600, false, "往下滑 → 不取消"],
  ] as const)("start=%d current=%d → %s（%s）", (startY, currentY, expected) => {
    expect(isSwipeCancel(startY, currentY)).toBe(expected);
  });

  it("門檻可覆寫（真機調參用）", () => {
    expect(isSwipeCancel(500, 470, 20)).toBe(true);
    expect(isSwipeCancel(500, 470, 40)).toBe(false);
  });
});
