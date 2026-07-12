// 費用三級告警與加檔幅度（決策 2026-07-12 cost-chip-parameters；spec/08 §8.6 費用護欄 2、3）。
//
// 白話：這裡是兩個產品判斷的唯一落點——「費用小燈該亮什麼顏色」與「按一下晶片
// 把上限加多少」。兩者都寫成決定性純函式（同樣輸入永遠同樣輸出），UI 只負責照著畫，
// 判斷本身可以直接單元測試。
export type CostTier = "ok" | "warn" | "over";

/** 黃燈門檻（拍板值）：花費達上限的八成轉黃——有實際反應時間，又不至於常駐變噪音。 */
export const WARN_RATIO = 0.8;

/** 晶片一檔加多少（USD，拍板值）：固定加 5——比乘法可預期，每按一次心裡有數。 */
export const SOFT_LIMIT_STEP_USD = 5;

/**
 * 三級告警判定（純函式）：
 *   - 「超限」只認 `exceeded` 旗標（ApiClient 是唯一真相源：花費「嚴格大於」上限、
 *     或估價失敗的 fail-closed 標記，才翻成 true）→ "over"（亮紅）。小燈不自己
 *     用比值重算一套超限——恰好花到上限（比值＝1）時引擎還不會攔停，小燈也就
 *     不該搶先亮紅，兩邊口徑一致（審查修正 2026-07-13）；
 *   - 輸入不合法（上限非正數、任一值不是有限數、花費為負）→ "over"（fail-closed，寧可誤紅不誤綠）；
 *   - 花費達上限八成（比值 ≥ 0.8，含到頂而 exceeded 未翻的邊界）→ "warn"；其餘 → "ok"。
 */
export function assessCostTier(
  estimatedUSD: number,
  softLimitUSD: number,
  exceeded: boolean,
): CostTier {
  if (exceeded === true) return "over";
  if (!Number.isFinite(estimatedUSD) || !Number.isFinite(softLimitUSD)) return "over";
  if (softLimitUSD <= 0 || estimatedUSD < 0) return "over";
  const ratio = estimatedUSD / softLimitUSD;
  if (ratio >= WARN_RATIO) return "warn";
  return "ok";
}

/**
 * 按一下晶片後的新上限（純函式）：現值固定加一檔（5 美元）。
 * 現值不合法（非正數、NaN）直接丟 RangeError——fail-closed，寧可當場爆錯，
 * 也不默默算出一個垃圾上限再餵給 setSoftLimitUSD。
 */
export function nextSoftLimitUSD(current: number): number {
  if (!Number.isFinite(current) || current <= 0) {
    throw new RangeError("soft limit must be a positive number of USD");
  }
  return current + SOFT_LIMIT_STEP_USD;
}
