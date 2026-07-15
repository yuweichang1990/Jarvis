// F3 熟手快車道（研究代號 02-1 傾倒模式、07-1 雙鍵）的決定性核心。
//
// 白話：熟手常常一口氣把想法全倒出來（傾倒），或想直接說「就畫」跳過續問。
// 這一檔收所有「可以在 LLM 之外判定」的規則——傾倒偵測、傾倒輪的提示指引文字、
// 「先別畫」下一輪的情境句、以及「就畫」跳過門檻時把未達標的軸標成推測的卡片改寫。
// 全部是純函式與常數：同樣輸入永遠得到同樣輸出，門檻常數以這裡為單一來源。
//
// 話術（主 agent 拍板逐字，2026-07-15 決策 expert-fast-lane）：
//   對照表開頭句「先把我聽到的攤開來對一下：」、欄名「你說的」「我怎麼理解」、
//   推測後綴「（推測）」、情境句「使用者請你先回到聊，剛那張圖先放著」。

import type { AxisMaturity, Card } from "./types";

// ── 傾倒偵測（F3a）────────────────────────────────────────────────────────
// 判定規則：單次輸入 ≥350 字，或（≥3 個非空行且 ≥200 字）。
// 字數以 trim 後的整段長度計（含段內空白與換行）；非空行＝trim 後非空的行。

export const DUMP_SINGLE_MIN_CHARS = 350;
export const DUMP_MULTILINE_MIN_CHARS = 200;
export const DUMP_MIN_LINES = 3;

/** 傾倒偵測：這一句是不是「一口氣倒了一整段」。決定性純函式。 */
export function isDumpInput(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length >= DUMP_SINGLE_MIN_CHARS) return true;
  if (trimmed.length < DUMP_MULTILINE_MIN_CHARS) return false;
  const nonEmptyLines = trimmed.split("\n").filter((line) => line.trim() !== "");
  return nonEmptyLines.length >= DUMP_MIN_LINES;
}

// ── 傾倒輪的提示指引（F3a 的情境塊；promptRecipe 在五塊之外追加）──────────────

export const DUMP_TABLE_OPENING = "先把我聽到的攤開來對一下：";
export const DUMP_TABLE_COLUMNS = ["你說的", "我怎麼理解"] as const;
export const SPECULATION_SUFFIX = "（推測）";

/** 傾倒輪指引全文（決定性渲染；DisciplineChecker 一字不改照跑，故明訂表格內不發問）。 */
export function dumpGuidanceBlock(): string {
  return [
    "【傾倒輪指引】",
    "使用者這一輪把大量想法一次倒進來了。請一輪吸收全部，不要只挑一句回應：",
    "- 感知訊號照實評：三軸評到你真的聽到的程度，不因資訊多就灌水。",
    "- 卡片照實沉澱：使用者講到的照原話記；沒講到的欄位由你補推測，" +
      `補的內容在末尾標 ${SPECULATION_SUFFIX} 三個字（含全形括號）並列入 unresolvedFields。`,
    `- 回覆開頭先給一張「我聽到這些」對照表：第一行逐字寫「${DUMP_TABLE_OPENING}」，` +
      `接著用 markdown 表格列兩欄，欄名是「${DUMP_TABLE_COLUMNS[0]}」與「${DUMP_TABLE_COLUMNS[1]}」；` +
      `你代填的推測內容，在該格末尾加 ${SPECULATION_SUFFIX}。` +
      "表格裡只陳述、不發問（不要出現問號）。",
    "- 表格之後照舊只問恰好一個問題：挑最承重的缺口問，其他缺口先記著。",
  ].join("\n");
}

// ── 「先別畫」下一輪的情境句（F3b）───────────────────────────────────────────

export const PARKED_PAUSE_LINE = "使用者請你先回到聊，剛那張圖先放著。";

/** 「先別畫」後下一輪的情境塊：帶逐字情境句，讓模型自然回到續問、不推銷那張圖。 */
export function parkedPauseBlock(): string {
  return `【情境】${PARKED_PAUSE_LINE}這一輪照常陪聊與續問，不主動提議畫圖。`;
}

// ── 「就畫」跳過門檻：未達標的軸標成推測（F3b）────────────────────────────────

export const AXIS_LABELS: Record<keyof AxisMaturity, string> = {
  problemAndAudience: "對象與痛點",
  userFlow: "使用流程",
  businessValue: "價值",
};

/** 三軸與三類卡片的固定對映（04-data §3.3 的卡片型別）。 */
const AXIS_CARD_TYPE: Record<keyof AxisMaturity, Card["type"]> = {
  problemAndAudience: "intent",
  userFlow: "flow",
  businessValue: "value",
};

/** 固定順序（與 AxisMaturity 欄位順序一致），確保輸出決定性。 */
const AXIS_ORDER: readonly (keyof AxisMaturity)[] = [
  "problemAndAudience",
  "userFlow",
  "businessValue",
];

/** 跳過某一軸時寫進 unresolvedFields 的註記（決定性文字）。 */
export function skippedAxisNote(axis: keyof AxisMaturity): string {
  return `${AXIS_LABELS[axis]}還沒聊到門檻，使用者按「就畫」先出圖，內容先當推測`;
}

/** 對單一卡片補上推測標記：validated 不降級（不覆蓋人給的判定），註記不重複追加。 */
function markCard(card: Card, note: string): Card {
  const fields = card.unresolvedFields ?? [];
  return {
    ...card,
    status: card.status === "validated" ? "validated" : "assumption",
    unresolvedFields: fields.includes(note) ? fields : [...fields, note],
  };
}

/** 某一軸完全沒有對應卡片時的占位卡：把「這一塊還是推測」誠實留痕。 */
function placeholderCard(axis: keyof AxisMaturity): Card {
  return {
    type: AXIS_CARD_TYPE[axis],
    title: `${AXIS_LABELS[axis]}（先當推測）`,
    status: "assumption",
    unresolvedFields: [skippedAxisNote(axis)],
  };
}

/**
 * 「就畫」跳過門檻時的卡片改寫（純函式、不可變）：低於 gate 的每一軸，
 * 對應型別的既有卡片全部標 assumption 並追加註記；該型別沒有卡片就補一張占位卡。
 * 沒有任何軸低於門檻時原樣返回。這是不變式「代填必標推測」在快車道上的落點。
 */
export function markSkippedAxes(
  cards: Card[] | undefined,
  axes: AxisMaturity,
  gate: number,
): Card[] | undefined {
  const skipped = AXIS_ORDER.filter((axis) => axes[axis] < gate);
  if (skipped.length === 0) return cards;
  let next: Card[] = [...(cards ?? [])];
  for (const axis of skipped) {
    const note = skippedAxisNote(axis);
    const type = AXIS_CARD_TYPE[axis];
    const hasCard = next.some((c) => c.type === type);
    next = hasCard
      ? next.map((c) => (c.type === type ? markCard(c, note) : c))
      : [...next, placeholderCard(axis)];
  }
  return next;
}
