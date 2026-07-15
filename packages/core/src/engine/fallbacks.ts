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

/**
 * 分批上畫被人動筆打斷（docs/decisions/2026-07-12-sceneport-async-batch-draw.md）：
 * 如實回報畫到第幾段；已畫的每一拍都是合法場景，照樣入卷，續畫由人開口。
 * 批次數字先驗形（審查 G1-3）：兩個都要是整數、drawn ≥ 1 且 drawn ≤ total——
 * 垃圾數字寧可整段不報數（句形照樣通順），也不對使用者報一個假數。
 */
export function drawInterruptedByHumanReply(
  baseReply: string,
  drawn: number,
  total: number,
): string {
  const numbersValid =
    Number.isInteger(drawn) && Number.isInteger(total) && drawn >= 1 && drawn <= total;
  const progress = numbersValid ? `畫到第 ${drawn} 段（共 ${total} 段）` : "畫到一半";
  return (
    `${baseReply}\n\n你動筆了，我先停手——這張圖${progress}，` +
    "畫上的都算數；想讓我接著畫就說一聲。"
  );
}

/**
 * 0 批中斷（審查 G1-3 拍板）：讓路發生在第一批上畫之前，畫布上根本沒有這張圖——
 * 引擎不記 DiagramEntry、整批不落盤，對話誠實說還沒畫上，不帶任何交付句。
 */
export function drawInterruptedBeforeStartReply(baseReply: string): string {
  return `${baseReply}\n\n你動筆了，我先停手——這張圖一段都還沒畫上；想讓我畫就說一聲。`;
}

/**
 * F3b「就畫」但路由查無命中（NoRouteError）：使用者明確要圖，不能無聲跳過——
 * 誠實說訊號還選不出圖（一般輪查無命中沿用既有行為：記 no_route、回覆不加話）。
 */
export function noRouteForcedReply(baseReply: string): string {
  return `${baseReply}\n\n現在的訊號還選不出圖——再多聊一兩句，訊號一到位我就直接畫。`;
}
