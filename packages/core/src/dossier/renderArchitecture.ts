// renderArchitectureMd——渲染 architecture.md：自由文字 ＋ 決定與取捨 ＋ 未回應質詰
// ＋ 已回應質詰（有時）＋ FR-38 變更註記（選填）。未回應／已回應質詰渲染直譯自
// dossier.py 的 _render_architecture_md（逐字一致）；決策渲染改寫為 FR-36 輕量 ADR
// 三段結構（背景／選項含被否方案／後果，原為 **title**：tradeoff）。
//
// 設計原則（冪等、確定性）：純函式、每次從頭生成；「## 決定與取捨」與「## 未回應質詰」
// 永遠存在（誠實佔位）；「## 已回應質詰」只在有 answered=true 時出現。
import type { DossierWritePlan } from "./types";
import { amendmentsFor } from "./renderIntent";

export function renderArchitectureMd(plan: DossierWritePlan): string {
  const chunks: string[] = [];

  if (plan.architectureMd && plan.architectureMd.trim().length > 0) {
    chunks.push(plan.architectureMd.trimEnd());
  }

  const decisions = plan.decisions ?? [];
  const decLines = ["## 決定與取捨"];
  if (decisions.length > 0) {
    for (const d of decisions) {
      decLines.push(`- **背景**：${d.background}`);
      decLines.push(`  - **選項（含被否方案）**：${d.options}`);
      decLines.push(`  - **後果**：${d.consequences}`);
    }
  } else {
    decLines.push("（尚無）");
  }
  chunks.push(decLines.join("\n"));

  const challenges = plan.openChallenges ?? [];
  const unanswered = challenges.filter((c) => !c.answered);
  const unchallLines = ["## 未回應質詰"];
  if (unanswered.length > 0) {
    for (const c of unanswered) unchallLines.push(`- ${c.angle}（嚴重度：${c.severity}）`);
  } else {
    unchallLines.push("（目前沒有）");
  }
  chunks.push(unchallLines.join("\n"));

  const answered = challenges.filter((c) => c.answered);
  if (answered.length > 0) {
    const ansLines = ["## 已回應質詰"];
    for (const c of answered) {
      ansLines.push(c.userResponse ? `- ${c.angle}：${c.userResponse}` : `- ${c.angle}`);
    }
    chunks.push(ansLines.join("\n"));
  }

  const archAmendments = amendmentsFor(plan.amendments, "architecture.md");
  if (archAmendments.length > 0) {
    const lines = ["## 變更註記"];
    for (const a of archAmendments) lines.push(`> ${a.note}`);
    chunks.push(lines.join("\n"));
  }

  return chunks.join("\n\n");
}
