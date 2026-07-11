// renderGlossaryMd——FR-42 詞彙表（glossary.md 選填小節）。使用者專屬用語對照，由 AI
// 從對話萃取、speculative=true 標「（推測）」、使用者可改。無 glossary 時回 null
// （commitPlan 不產生 glossary.md）。純函式，每次從頭生成。
import type { DossierWritePlan } from "./types";

export function renderGlossaryMd(plan: DossierWritePlan): string | null {
  const glossary = plan.glossary ?? [];
  if (glossary.length === 0) return null;

  const lines = ["# 詞彙表", ""];
  for (const item of glossary) {
    const speculative = item.speculative ? "（推測）" : "";
    lines.push(`- **${item.term}**：${item.meaning}${speculative}`);
  }
  return lines.join("\n") + "\n";
}
