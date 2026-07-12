// T-14 ApiClient：包官方 @anthropic-ai/sdk 的唯一對外連線模組（ADR-13 決定 5：不用 agent framework）。
// 金鑰只在發請求當場向注入的 keyProvider 取用，不保存、不落地（tools/arch-guardrails 規則 c）。
export { createApiClient, buildSdkOptions, classifyApiError, createUsageLedger } from "./apiClient";
export type { UsageLedger } from "./apiClient";
export { MODEL_IDS, PRICE_TABLE_USD_PER_MTOK, DEFAULT_SOFT_LIMIT_USD } from "./modelMap";
// 費用三級告警與加檔幅度（決策 2026-07-12 cost-chip-parameters）：決定性純函式。
export { assessCostTier, nextSoftLimitUSD, SOFT_LIMIT_STEP_USD, WARN_RATIO } from "./costTier";
export type { CostTier } from "./costTier";
export { KeyMissingError } from "./types";
export type {
  ApiErrorKind,
  KeyProvider,
  ModelTier,
  RawStreamEvent,
  SdkClientLike,
  SdkFactory,
  SessionUsage,
  StreamEvent,
  StreamRequest,
  StreamUsage,
  SystemBlock,
  ToolDefinition,
} from "./types";
