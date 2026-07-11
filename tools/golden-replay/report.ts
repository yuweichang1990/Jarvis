// golden-replay：比對報告輸出（JSON＋人可讀 markdown）。

import type { Baseline } from "./baseline";
import type { ComparisonSummary } from "./compare";
import { AXIS_TOLERANCE } from "./compare";

export interface TurnRecord {
  turn: number;
  userText: string;
  phase: string;
  intentCategory: string;
  axisMaturity: { problemAndAudience: number; userFlow: number; businessValue: number };
  diagramsDrawn: string[];
  warnings: string[];
}

export interface ReplayReport {
  mode: "offline" | "live";
  dialogue: string;
  tolerancePerAxis: number;
  turns: TurnRecord[];
  baseline: Baseline;
  comparison: ComparisonSummary;
  generatedNote: string;
}

const AXIS_LABEL: Record<string, string> = {
  problemAndAudience: "誰與痛（problemAndAudience）",
  userFlow: "使用流程（userFlow）",
  businessValue: "商業價值（businessValue）",
};

export function renderMarkdown(r: ReplayReport): string {
  const lines: string[] = [];
  lines.push(`# golden set 重放報告（${r.mode === "live" ? "真模型" : "離線假件"}）`);
  lines.push("");
  lines.push(`- 逐字稿：\`${r.dialogue}\``);
  lines.push(`- 容差：每軸 ±${AXIS_TOLERANCE}（暫定值，實測後定案）`);
  lines.push(`- ${r.generatedNote}`);
  lines.push("");
  lines.push("## 逐輪感知訊號");
  lines.push("");
  lines.push("| 輪 | 使用者說（節錄） | 階段 | 意圖分類 | 誰與痛 | 流程 | 價值 | 產圖 |");
  lines.push("|---|---|---|---|---|---|---|---|");
  for (const t of r.turns) {
    const excerpt = t.userText.length > 24 ? `${t.userText.slice(0, 24)}…` : t.userText;
    const a = t.axisMaturity;
    const diagrams = t.diagramsDrawn.length > 0 ? t.diagramsDrawn.join("、") : "—";
    lines.push(
      `| ${t.turn} | ${excerpt} | ${t.phase} | ${t.intentCategory} | ${a.problemAndAudience} | ${a.userFlow} | ${a.businessValue} | ${diagrams} |`,
    );
  }
  lines.push("");
  lines.push("## 最終三軸落點對基準");
  lines.push("");
  lines.push("| 軸 | 重放 | 基準 | 差距 | 容差內 |");
  lines.push("|---|---|---|---|---|");
  for (const row of r.comparison.axisRows) {
    const mark = row.withinTolerance ? "是" : "**⚠ 超容差**";
    lines.push(
      `| ${AXIS_LABEL[row.axis] ?? row.axis} | ${row.replay} | ${row.baseline} | ${row.delta.toFixed(3)} | ${mark} |`,
    );
  }
  lines.push("");
  const gateReplay = r.comparison.gateTurnReplay === null ? "未達標" : `第 ${r.comparison.gateTurnReplay} 輪`;
  lines.push(`- 達標輪次（三軸首次全數 ≥ 0.7）：重放＝${gateReplay}；基準＝無（卷宗無逐輪紀錄，僅列參考）。`);
  lines.push(`- 卷宗最終階段（參考，不比對）：${r.baseline.finalPhaseInformational}——${r.baseline.provenance}`);
  const warned = r.turns.filter((t) => t.warnings.length > 0);
  if (warned.length > 0) {
    lines.push("");
    lines.push("## 警告");
    for (const t of warned) lines.push(`- 第 ${t.turn} 輪：${t.warnings.join("；")}`);
  }
  lines.push("");
  lines.push(`## 判定：${r.comparison.verdict === "pass" ? "通過（有基準項全數在容差內）" : r.comparison.verdict === "fail" ? "**未通過**（有軸超容差，見上表標紅）" : "僅供參考"}`);
  lines.push("");
  return lines.join("\n");
}
