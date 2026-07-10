// ApiClient scaffold (T-03). Real implementation lands in T-14: wraps @anthropic-ai/sdk
// (streamMessage, getSessionUsage). Requests raw key material from key-vault at call time only;
// never holds or persists it (enforced by tools/arch-guardrails, rule c).
export const API_CLIENT_SCAFFOLD = true;
