// golden-replay：基準值抽取。
// 標準答案集是 examples/expense-app 的既有卷宗。誠實原則：抽得到的才是基準，
// 抽不到的標 null（無基準），比對時列為「參考資訊」而不是硬湊出來的合格線。
//
// 現況（2026-07-10）：
// - 卷宗 .design/session.json 只有「最終」三軸落點與階段，沒有逐輪紀錄
//   （技能形態當時未把每輪感知訊號存檔）——所以逐輪基準全部是 null。
// - 逐字稿（tests/dialogues/03-family-budget.md）只涵蓋意圖半場五輪；
//   session.json 的 phase=arch_design 是後續架構討論的結果，超出逐字稿範圍，
//   因此「最終階段」不可比，只列參考。可比的是三軸最終落點（意圖半場收斂值）。

import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface AxisTriple {
  problemAndAudience: number;
  userFlow: number;
  businessValue: number;
}

export interface Baseline {
  /** 技能形態的三軸最終落點（可比）。 */
  finalAxes: AxisTriple;
  /** 技能形態卷宗記錄的最終階段（不可比——逐字稿只涵蓋意圖半場，列參考）。 */
  finalPhaseInformational: string;
  /** 逐輪基準：現有卷宗抽不到，誠實標 null。 */
  perTurn: null;
  /** 達標輪次（三軸首次全數 ≥ 門檻）：逐輪紀錄不存在，誠實標 null。 */
  gateTurn: null;
  /** 基準來源與限制的白話說明（進報告）。 */
  provenance: string;
}

export function extractBaseline(repoRoot: string): Baseline {
  const sessionPath = join(repoRoot, "examples", "expense-app", ".design", "session.json");
  const session = JSON.parse(readFileSync(sessionPath, "utf-8")) as {
    phase: string;
    axisMaturity: AxisTriple;
  };
  return {
    finalAxes: { ...session.axisMaturity },
    finalPhaseInformational: session.phase,
    perTurn: null,
    gateTurn: null,
    provenance:
      "基準取自 examples/expense-app/.design/session.json 的最終三軸落點；" +
      "該卷宗沒有逐輪感知紀錄，逐輪與達標輪次無基準（標 null，僅列重放值供參考）；" +
      "卷宗最終階段 arch_design 超出逐字稿（意圖半場五輪）的涵蓋範圍，不納入合格判定。",
  };
}
