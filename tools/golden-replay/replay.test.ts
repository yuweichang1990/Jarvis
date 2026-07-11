// T-16 離線驗證：用預錄假件驅動整條重放管線，證明工具本身正確——
// 輪數對、比對數學對、容差判定對、達標輪次對、報告如實標紅。
// （分數是預錄的，不代表模型真實感知；真模型比對走 --live。）

import { describe, expect, it } from "vitest";
import { compareAxes, gateTurnOf, AXIS_TOLERANCE } from "./compare";
import { renderMarkdown } from "./report";
import { runReplay } from "./replay";

const BASELINE_AXES = { problemAndAudience: 0.8, userFlow: 0.75, businessValue: 0.7 };

describe("golden-replay 離線管線", () => {
  it("跑完五輪、最終三軸落點與基準逐軸零差距、判定 pass", async () => {
    const report = await runReplay({ mode: "offline" });
    expect(report.turns.length).toBe(5);
    const last = report.turns[4].axisMaturity;
    expect(last).toEqual(BASELINE_AXES);
    expect(report.comparison.axisRows.every((r) => r.delta === 0)).toBe(true);
    expect(report.comparison.allWithinTolerance).toBe(true);
    expect(report.comparison.verdict).toBe("pass");
  });

  it("達標輪次＝第 5 輪（三軸首次全數 ≥ 0.7），且該輪產出 journey 圖", async () => {
    const report = await runReplay({ mode: "offline" });
    expect(report.comparison.gateTurnReplay).toBe(5);
    expect(report.turns[4].diagramsDrawn).toContain("journey");
    // 基準無逐輪紀錄，誠實標 null（參考不判定）。
    expect(report.comparison.gateTurnBaseline).toBeNull();
  });

  it("逐輪階段與意圖分類如實轉錄自 report_signals", async () => {
    const report = await runReplay({ mode: "offline" });
    expect(report.turns[0].phase).toBe("intent_open");
    expect(report.turns[1].phase).toBe("intent_clarify");
    expect(report.turns[3].intentCategory).toBe("user_flow");
  });
});

describe("比對數學（純函式）", () => {
  it("容差判定：0.1 內為過、超過標紅", () => {
    const rows = compareAxes(
      { problemAndAudience: 0.8, userFlow: 0.65, businessValue: 0.55 },
      BASELINE_AXES,
    );
    expect(rows[0].withinTolerance).toBe(true); // 差 0
    expect(rows[1].delta).toBeCloseTo(0.1, 9);
    expect(rows[1].withinTolerance).toBe(true); // 恰在容差上，算過
    expect(rows[2].delta).toBeCloseTo(0.15, 9);
    expect(rows[2].withinTolerance).toBe(false); // 超容差
    expect(AXIS_TOLERANCE).toBe(0.1);
  });

  it("達標輪次：首次三軸全數達門檻；從未達標回 null", () => {
    const rising = [
      { problemAndAudience: 0.5, userFlow: 0.2, businessValue: 0.2 },
      { problemAndAudience: 0.7, userFlow: 0.7, businessValue: 0.6 },
      { problemAndAudience: 0.8, userFlow: 0.75, businessValue: 0.7 },
    ];
    expect(gateTurnOf(rising, 0.7)).toBe(3);
    expect(gateTurnOf(rising.slice(0, 2), 0.7)).toBeNull();
  });
});

describe("報告輸出", () => {
  it("markdown 對超容差軸標紅、對無基準項誠實標示", async () => {
    const report = await runReplay({ mode: "offline" });
    // 人工把一軸改成超容差，驗證標紅路徑。
    const tampered = {
      ...report,
      comparison: {
        ...report.comparison,
        axisRows: compareAxes(
          { problemAndAudience: 0.8, userFlow: 0.75, businessValue: 0.5 },
          BASELINE_AXES,
        ),
        allWithinTolerance: false,
        verdict: "fail" as const,
      },
    };
    const md = renderMarkdown(tampered);
    expect(md).toContain("⚠ 超容差");
    expect(md).toContain("未通過");
    expect(md).toContain("卷宗無逐輪紀錄");
    const cleanMd = renderMarkdown(report);
    expect(cleanMd).toContain("通過（有基準項全數在容差內）");
    expect(cleanMd).not.toContain("⚠ 超容差");
  });
});
