// renderIntentMd——渲染 intent.md：敘事段 ＋ 三類卡片固定區塊 ＋ 矛盾區塊（選填）
// ＋ FR-42 限制條件節（選填）＋ FR-38 變更註記（選填）。直譯自 dossier.py 的
// _render_intent_md（卡片與矛盾區塊逐字一致）。純函式：同輸入必同輸出、每次從頭生成。
import type { Amendment, Card, DossierWritePlan } from "./types";

const STATUS_LABELS: Record<string, string> = { assumption: "假設", validated: "已驗證" };

const CARD_SECTIONS: ReadonlyArray<[Card["type"], string]> = [
  ["intent", "## 意圖卡"],
  ["flow", "## 流程卡"],
  ["value", "## 價值假設卡"],
];

function renderCardLine(card: Card): string {
  let line = `- **${card.title}**`;
  if (card.body) line += `：${card.body}`;
  if (card.type === "value") {
    const label = STATUS_LABELS[card.status ?? "assumption"] ?? (card.status ?? "assumption");
    line += `（狀態：${label}）`;
    if (card.howToVerify) line += `（怎麼驗：${card.howToVerify}）`;
  }
  if (card.type === "flow" && card.doneLooksLike) {
    line += `（成了的樣子：${card.doneLooksLike}）`;
  }
  if (card.unresolvedFields && card.unresolvedFields.length > 0) {
    line += `（待釐清：${card.unresolvedFields.join("、")}）`;
  }
  return line;
}

function amendmentsFor(amendments: Amendment[] | undefined, file: string): Amendment[] {
  return (amendments ?? []).filter((a) => a.file === file || a.file === file.replace(/\.md$/, ""));
}

export function renderIntentMd(plan: DossierWritePlan): string {
  const chunks: string[] = [];

  if (plan.intentMd && plan.intentMd.trim().length > 0) {
    chunks.push(plan.intentMd.trimEnd());
  }

  const structuredProvided = plan.cards !== undefined || plan.contradictions !== undefined;
  if (structuredProvided) {
    const cards = plan.cards ?? [];
    for (const [cardType, header] of CARD_SECTIONS) {
      const lines = [header];
      for (const card of cards) {
        if (card.type === cardType) lines.push(renderCardLine(card));
      }
      chunks.push(lines.join("\n"));
    }
    if (plan.contradictions && plan.contradictions.length > 0) {
      const lines = ["## 矛盾（點名紀錄）"];
      for (const c of plan.contradictions) {
        lines.push(`- ${c.description}${c.resolved ? "（已解）" : ""}`);
      }
      chunks.push(lines.join("\n"));
    }
  }

  if (plan.constraints && plan.constraints.length > 0) {
    const lines = ["## 限制條件"];
    for (const c of plan.constraints) lines.push(`- ${c}`);
    chunks.push(lines.join("\n"));
  }

  const intentAmendments = amendmentsFor(plan.amendments, "intent.md");
  if (intentAmendments.length > 0) {
    const lines = ["## 變更註記"];
    for (const a of intentAmendments) lines.push(`> ${a.note}`);
    chunks.push(lines.join("\n"));
  }

  return chunks.join("\n\n");
}

export { amendmentsFor };
