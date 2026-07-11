// T-15 保底輸出（03-interfaces §7 錯誤與保底總表）。一種失敗只有一種保底；
// 涉及畫圖的保底一律「明講沒成＋改貼等價文字表格」，全程不出現靜態圖片。

/** 把（可能不合法的）草稿盡力渲染成等價的文字表格；完全無法解析時誠實佔位。 */
export function renderFallbackTable(draft: unknown): string {
  const rows: [string, string][] = [];
  if (draft && typeof draft === "object") {
    const d = draft as Record<string, unknown>;
    if (typeof d.title === "string") rows.push(["標題", d.title]);
    if (d.format === "mermaid" && typeof d.source === "string") {
      const firstLines = d.source.split("\n").slice(0, 8).join("；");
      rows.push(["內容（草稿原文節錄）", firstLines]);
    }
    if (d.format === "skeleton" && Array.isArray(d.elements)) {
      const labels = d.elements
        .map((e) => (e && typeof e === "object" ? ((e as Record<string, unknown>).label ?? (e as Record<string, unknown>).semanticKey) : undefined))
        .filter((x): x is string => typeof x === "string");
      rows.push(["內容（元素清單）", labels.join("、")]);
    }
    if (typeof d.approxNote === "string") rows.push(["近似說明", d.approxNote]);
  }
  if (rows.length === 0) rows.push(["說明", "草稿無法解析，這輪先用對話把內容講清楚"]);
  return ["| 項目 | 內容 |", "|---|---|", ...rows.map(([k, v]) => `| ${k} | ${v} |`)].join("\n");
}

/** §7 第 6 列：草稿驗不過或轉換丟例外——明講沒畫成、改貼文字表格。 */
export function diagramFailureReply(baseReply: string, table: string): string {
  return `${baseReply}\n\n這張圖這步沒畫成，先把等價的內容用表格放在這裡：\n\n${table}`;
}

/** §7 第 8 列：起草串流中斷——已收內容保留、如實告知、由人按繼續（絕不自動重試）。 */
export function draftInterruptedReply(baseReply: string): string {
  return (
    `${baseReply}\n\n我畫到一半斷了，剩下的還沒畫；` +
    "按「繼續」我會把這張圖完整重畫一遍，你畫的元素不會動。"
  );
}

/** §7 第 11 列：卷宗落盤失敗——整批不落、對話明講這步沒記成。 */
export function dossierFailureNote(baseReply: string): string {
  return `${baseReply}\n\n（提醒：這步沒記成——卷宗這輪沒有落盤，剛談的結論我下一輪會再記一次。）`;
}
