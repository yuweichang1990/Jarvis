// T-14：模型三級對映與牌價表。
// 對映語意（03-interfaces §4.2）：flagship＝opus 主力對話、mid＝sonnet 廉價回合、
// light＝haiku 工具性呼叫；實際 id 依 docs/replan_2026-07-09.md 拍板。
// 牌價（USD／百萬 token，2026-06 官方牌價；mid 的限時優惠價不採計，以正式牌價估算偏保守）。
import type { ModelTier, StreamUsage } from "./types";

export const MODEL_IDS = {
  flagship: "claude-opus-4-8",
  mid: "claude-sonnet-5",
  light: "claude-haiku-4-5",
} as const satisfies Record<ModelTier, string>;

/** 三級對映涵蓋到的模型 id 全集；牌價表以此為鍵，兩表不同步會在編譯期就紅。 */
export type KnownModelId = (typeof MODEL_IDS)[ModelTier];

export const PRICE_TABLE_USD_PER_MTOK: Record<KnownModelId, { input: number; output: number }> = {
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

/** 快取「讀取」價為輸入牌價的一折；「寫入」價為輸入牌價的 1.25 倍（官方 prompt caching 計價）。 */
const CACHE_READ_PRICE_RATIO = 0.1;
const CACHE_WRITE_PRICE_RATIO = 1.25;

/** 單場軟上限預設值（USD）；可設定，正式設定入口在 Settings（T-24）接上。 */
export const DEFAULT_SOFT_LIMIT_USD = 10;

/** 三級對映查表；未知等級直接丟錯（fail-closed，不猜模型）。 */
export function resolveModelId(tier: ModelTier): KnownModelId {
  const id = MODEL_IDS[tier];
  if (id === undefined) {
    throw new RangeError(`unknown model tier: ${String(tier)}`);
  }
  return id;
}

/** 依該次呼叫使用的等級牌價估算花費（USD），供本場累計（護欄二）。 */
export function estimateCallUSD(tier: ModelTier, usage: StreamUsage): number {
  const price = PRICE_TABLE_USD_PER_MTOK[resolveModelId(tier)];
  const usd =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheReadTokens * price.input * CACHE_READ_PRICE_RATIO +
    usage.cacheCreationTokens * price.input * CACHE_WRITE_PRICE_RATIO;
  return usd / 1_000_000;
}
