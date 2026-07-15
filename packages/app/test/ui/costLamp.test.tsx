// @vitest-environment jsdom
//
// 費用小燈（決策 2026-07-12 cost-chip-parameters）：安靜的圓點＋累計金額，
// 三級變色交給 assessCostTier 純函式；只講花費與上限，永不顯示進度或分數。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CostLamp, costLampAriaLabel } from "../../src/ui/CostLamp";

afterEach(cleanup);

function lamp(): HTMLElement {
  return screen.getByTestId("cost-lamp");
}

describe("CostLamp 三級變色與白話標籤", () => {
  it("低於八成 → ok；達八成 → warn；exceeded → over", () => {
    const { rerender } = render(<CostLamp estimatedUSD={0.42} softLimitUSD={10} exceeded={false} />);
    expect(lamp().getAttribute("data-tier")).toBe("ok");
    expect(lamp().textContent).toContain("$0.42");

    rerender(<CostLamp estimatedUSD={8} softLimitUSD={10} exceeded={false} />);
    expect(lamp().getAttribute("data-tier")).toBe("warn");

    rerender(<CostLamp estimatedUSD={10.5} softLimitUSD={10} exceeded={true} />);
    expect(lamp().getAttribute("data-tier")).toBe("over");
  });

  it("aria-label 是白話句：講花費與上限，整數上限不帶小數", () => {
    render(<CostLamp estimatedUSD={0.42} softLimitUSD={10} exceeded={false} />);
    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 0.42 美元，上限 10 美元");
    expect(costLampAriaLabel(12.4, 15)).toBe("這場已花約 12.40 美元，上限 15 美元");
  });

  it("估價值不是有限數（防呆）：fail-closed 亮紅、金額顯示「—」不裝正常", () => {
    render(<CostLamp estimatedUSD={Number.NaN} softLimitUSD={10} exceeded={false} />);
    expect(lamp().getAttribute("data-tier")).toBe("over");
    expect(lamp().textContent).toContain("$—");
  });

  it("永不顯示進度或分數：內容只有金額，沒有百分比、沒有成熟度字樣", () => {
    render(<CostLamp estimatedUSD={8} softLimitUSD={10} exceeded={false} />);
    expect(lamp().textContent).not.toContain("%");
    expect(lamp().getAttribute("aria-label")).not.toContain("%");
  });
});
