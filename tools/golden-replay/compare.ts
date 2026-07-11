// golden-replay：比對邏輯（純函式）。
// 容差依 design-2026-07-10/03-architecture.md §11 開放問題 5：暫定每軸 0.1，實測後定案。

import type { AxisTriple, Baseline } from "./baseline";

export const AXIS_TOLERANCE = 0.1;

export interface AxisComparison {
  axis: keyof AxisTriple;
  replay: number;
  baseline: number;
  delta: number;
  withinTolerance: boolean;
}

export function compareAxes(replayFinal: AxisTriple, baselineFinal: AxisTriple): AxisComparison[] {
  const axes: Array<keyof AxisTriple> = ["problemAndAudience", "userFlow", "businessValue"];
  return axes.map((axis) => {
    const replay = replayFinal[axis];
    const baseline = baselineFinal[axis];
    const delta = Math.abs(replay - baseline);
    // 浮點誤差保護：容差判定用 1e-9 的餘裕，避免 0.1 恰好值被誤判。
    return { axis, replay, baseline, delta, withinTolerance: delta <= AXIS_TOLERANCE + 1e-9 };
  });
}

/** 達標輪次：三軸首次全數 ≥ 門檻的輪次（1 起算）；從未達標回 null。 */
export function gateTurnOf(perTurnAxes: AxisTriple[], gate: number): number | null {
  for (let i = 0; i < perTurnAxes.length; i += 1) {
    const a = perTurnAxes[i];
    if (a.problemAndAudience >= gate && a.userFlow >= gate && a.businessValue >= gate) {
      return i + 1;
    }
  }
  return null;
}

export interface ComparisonSummary {
  axisRows: AxisComparison[];
  allWithinTolerance: boolean;
  gateTurnReplay: number | null;
  gateTurnBaseline: number | null;
  verdict: "pass" | "fail" | "informational";
}

export function summarize(
  replayPerTurn: AxisTriple[],
  baseline: Baseline,
  gate: number,
): ComparisonSummary {
  const finalAxes = replayPerTurn[replayPerTurn.length - 1];
  const axisRows = compareAxes(finalAxes, baseline.finalAxes);
  const allWithinTolerance = axisRows.every((r) => r.withinTolerance);
  return {
    axisRows,
    allWithinTolerance,
    gateTurnReplay: gateTurnOf(replayPerTurn, gate),
    gateTurnBaseline: baseline.gateTurn,
    // 合格判定只看「有基準」的部分：三軸最終落點。達標輪次無基準，列參考。
    verdict: allWithinTolerance ? "pass" : "fail",
  };
}
