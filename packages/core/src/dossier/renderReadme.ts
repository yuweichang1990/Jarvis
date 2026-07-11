// renderReadme——整份重生 README.md：FR-39 導讀段（產品定位句、建議閱讀順序、最後
// 更新日）＋ 文件存在狀態 ＋ 圖表清單。直譯自 dossier.py 的 _generate_readme（文件與
// 圖表兩節），改寫加上 FR-39 導讀段；圖表列隨 DiagramEntry 改形（file→sceneFile）。
//
// 純函式化：原版讀磁碟判斷檔案是否存在、merge 累積 diagrams.json；本函式改由 plan 推導
// （存在＝本計畫會寫該檔；圖表清單＝plan.diagrams，累積由引擎 SessionState 維護）。
import type { DossierWritePlan } from "./types";
import { willWriteArchitecture, willWriteIntent } from "./planScope";

const READING_ORDER =
  "建議閱讀順序：先讀 intent.md（想做什麼），再看 diagrams/（長什麼樣），最後讀 architecture.md（怎麼搭）。";

// 取 intent.md 的定位句：敘事段第一行非空、非 markdown 標題的內容（FR-39）。
function productPositioning(intentMd: string | undefined): string {
  if (!intentMd) return "（此卷宗尚未定位）";
  for (const raw of intentMd.split("\n")) {
    const line = raw.trim();
    if (line.length > 0 && !line.startsWith("#")) return line;
  }
  return "（此卷宗尚未定位）";
}

export function renderReadme(plan: DossierWritePlan): string {
  const lines: string[] = [];
  lines.push("# 卷宗索引");
  lines.push("");
  lines.push(productPositioning(plan.intentMd));
  lines.push("");
  lines.push(READING_ORDER);
  lines.push("");
  lines.push(`最後更新：${plan.lastUpdated ?? "（未記錄）"}`);
  lines.push("");

  lines.push("## 文件");
  lines.push("");
  lines.push(`- intent.md：${willWriteIntent(plan) ? "✓ 存在" : "（尚未建立）"}`);
  lines.push(`- architecture.md：${willWriteArchitecture(plan) ? "✓ 存在" : "（尚未建立）"}`);
  lines.push("");

  lines.push("## 圖表");
  lines.push("");
  const diagrams = [...(plan.diagrams ?? [])].sort((a, b) => a.sceneFile.localeCompare(b.sceneFile));
  if (diagrams.length === 0) {
    lines.push("（尚無圖表）");
  } else {
    lines.push("| 圖名 | 檔案 | 備註 |");
    lines.push("|---|---|---|");
    for (const entry of diagrams) {
      const note = entry.approxNote ? `（${entry.approxNote}）` : "";
      lines.push(`| ${entry.name} | ${entry.sceneFile} | ${note} |`);
    }
  }

  return lines.join("\n") + "\n";
}
