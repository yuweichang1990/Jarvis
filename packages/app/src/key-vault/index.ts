// KeyVault scaffold (T-03). This is the ONLY module allowed to hold or read raw API-key material
// (enforced by tools/arch-guardrails, rule c). Real implementation (setKey, getKey, validateKey,
// one-tap clear) lands in T-20.
export const KEY_VAULT_SCAFFOLD = true;
