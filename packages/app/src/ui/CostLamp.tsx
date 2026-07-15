// 費用小燈 CostLamp（決策 2026-07-12 cost-chip-parameters；spec/08 §8.6 費用護欄 2）。
//
// 白話：頂欄一枚安靜的小圓點加累計金額——花費低於上限八成是暖綠、達八成轉黃、
// 到達或超過上限（或估價失敗，fail-closed）亮紅。只顯示「花了多少、上限多少」，
// 永不顯示任何進度或分數（費用與失敗屬於異常通道，不是成績單）。
// 三級判定交給 costTier 的決定性純函式，本檔只負責照著畫。
import type { CSSProperties } from "react";
import { assessCostTier, type CostTier } from "../api-client/costTier";
import { TOKENS } from "./theme";

export interface CostLampProps {
  /** 本場累計估價（USD）；來源是真 ApiClient 的 getSessionUsage().estimatedUSD。 */
  estimatedUSD: number;
  /** 目前的單場軟上限（USD）；來源是真 ApiClient 的 getSoftLimitUSD()。 */
  softLimitUSD: number;
  /** 軟上限判定（含估價失敗的 fail-closed 標記）；來源是 getSessionUsage().exceeded。 */
  exceeded: boolean;
}

/** 金額白話化（純函式）：整數不帶小數（「上限 10 美元」），其餘取兩位；非有限數回「—」。 */
function formatUSD(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** 小燈的無障礙標籤（純函式，白話 zh-TW）：只講花費與上限，沒有任何分數。 */
export function costLampAriaLabel(estimatedUSD: number, softLimitUSD: number): string {
  return `這場已花約 ${formatUSD(estimatedUSD)} 美元，上限 ${formatUSD(softLimitUSD)} 美元`;
}

/** 三級對應的圓點顏色（語意 token，深色主題自動換階）：暖綠安靜、黃提醒、紅到頂。 */
const DOT_COLORS: Record<CostTier, string> = {
  ok: TOKENS.success,
  warn: TOKENS.warning,
  over: TOKENS.danger,
};

export function CostLamp({ estimatedUSD, softLimitUSD, exceeded }: CostLampProps): JSX.Element {
  const tier = assessCostTier(estimatedUSD, softLimitUSD, exceeded);
  const label = costLampAriaLabel(estimatedUSD, softLimitUSD);
  return (
    // 刻意不用 role="status"（live region）：小燈的本分是安靜待著，不逐輪對讀屏器出聲。
    <span data-testid="cost-lamp" data-tier={tier} aria-label={label} title={label} style={styles.lamp}>
      <span aria-hidden="true" style={{ ...styles.dot, background: DOT_COLORS[tier] }} />
      <span aria-hidden="true" style={styles.amount}>
        ${Number.isFinite(estimatedUSD) ? estimatedUSD.toFixed(2) : "—"}
      </span>
    </span>
  );
}

const styles: Record<string, CSSProperties> = {
  lamp: { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: TOKENS.textSecondary },
  dot: { width: 8, height: 8, borderRadius: "50%", flexShrink: 0 },
  amount: { fontVariantNumeric: "tabular-nums" },
};
