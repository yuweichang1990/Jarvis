// F1 狀態外化光譜——白話環境句的決定性核心
// （決策 2026-07-15 status-externalization-spectrum；研究代號 05-2 白話環境訊號）。
//
// 白話：使用者在設定頁自選「要不要看到 jarvis 對這場設計聊到哪的感覺」。選了之後，
// 這裡負責把三軸成熟度翻成一兩句日常白話（例如「誰會用開始有輪廓了」），
// 永遠不出現任何數字或分數——進度隱形鐵律禁的是「成績單」，白話句只是環境訊號。
// 全部是零 IO 純函式：同輸入永遠同輸出，方便單元測試與重放比對。
import type { AxisMaturity, Phase } from "./router";

// 供呈現層一站取用：轉出 router 的同一個型別 binding（re-export 同一 binding 不算
// barrel 撞名，見 router.ts 檔頭對 SchemaValidationError 的說明）。
export type { AxisMaturity, Phase };

/** 三檔成熟度：<0.4 起步（low）、0.4–<0.7 成形中（mid）、≥0.7 大致清楚（high）。 */
export type AxisTier = "low" | "mid" | "high";

/** 三軸的鍵名（沿用 AxisMaturity 的欄位）。 */
export type AxisKey = keyof AxisMaturity;

/** 固定軸序（同分時的決勝順序）：問題與對象 → 使用者流程 → 價值。 */
const AXIS_ORDER: readonly AxisKey[] = ["problemAndAudience", "userFlow", "businessValue"];

/** 三軸的白話名稱（微儀表 hover／長按的提示用）。 */
export const AXIS_LABELS: Readonly<Record<AxisKey, string>> = {
  problemAndAudience: "問題與對象",
  userFlow: "使用者流程",
  businessValue: "價值",
};

/**
 * 九句話術（主 agent 定稿，逐字用，不得改寫）：每軸三檔各一句。
 * 這是唯一的話術來源——環境句與微儀表提示都從這裡取，不另抄一份。
 */
export const AXIS_STATUS_PHRASES: Readonly<Record<AxisKey, Readonly<Record<AxisTier, string>>>> = {
  problemAndAudience: {
    low: "還在摸這是為誰解決什麼痛",
    mid: "誰會用開始有輪廓了",
    high: "大概摸清了誰會用、為了什麼痛",
  },
  userFlow: {
    low: "還沒聊到他們會怎麼走一遍",
    mid: "怎麼走一遍聊出雛形了",
    high: "使用者怎麼走一遍已經說得出來",
  },
  businessValue: {
    low: "為什麼值得做還沒著墨",
    mid: "為什麼值得做有了初步說法",
    high: "為什麼值得做講得清楚了",
  },
};

/**
 * 邊界輸入的保底整流（fail-closed 退保底，不吞錯也不炸畫面）：
 * 分數應是 0–1 的有限數；非有限數（NaN、Infinity）當 0（起步檔），
 * 有限但超界的值夾回 0–1。這函式只服務顯示層，寧可低估、不猜高。
 */
function normalizeScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(1, Math.max(0, score));
}

/** 分數對三檔（決定性純函式）：<0.4 起步、0.4–<0.7 成形中、≥0.7 大致清楚。 */
export function axisTier(score: number): AxisTier {
  const s = normalizeScore(score);
  if (s >= 0.7) return "high";
  if (s >= 0.4) return "mid";
  return "low";
}

/** 依「分數高到低、同分照固定軸序」排出三軸名次（回傳新陣列，不動輸入）。 */
function rankAxes(maturity: AxisMaturity): AxisKey[] {
  return [...AXIS_ORDER].sort((a, b) => {
    const diff = normalizeScore(maturity[b]) - normalizeScore(maturity[a]);
    return diff !== 0 ? diff : AXIS_ORDER.indexOf(a) - AXIS_ORDER.indexOf(b);
  });
}

/**
 * 白話環境句（ambient 檔的輸出；決定性純函式，永無數字）。
 *
 * 組句規則：分數最高的軸放前、最低的放後、中間軸省略（至多兩短句）；
 * 三軸落在同一檔就只給一句概括（取名次最前的軸那句）。
 *
 * phase 參數目前不影響輸出：簽名先保留，等擁有者實測後再決定要不要
 * 分階段換語氣（見決策紀錄）。測試以「六個階段輸出一致」鎖住這個現狀。
 */
export function ambientStatus(maturity: AxisMaturity, _phase: Phase): string {
  const ranked = rankAxes(maturity);
  const top = ranked[0];
  const bottom = ranked[2];
  const topPhrase = AXIS_STATUS_PHRASES[top][axisTier(maturity[top])];
  const sameTier = ranked.every((axis) => axisTier(maturity[axis]) === axisTier(maturity[top]));
  if (sameTier) return `${topPhrase}。`;
  const bottomPhrase = AXIS_STATUS_PHRASES[bottom][axisTier(maturity[bottom])];
  return `${topPhrase}，${bottomPhrase}。`;
}
