// T-20 KeyVault：金鑰明文唯一持有者。本目錄是 arch-guardrails 規則 c（金鑰物料）
// 與規則 d（getKey 呼叫點）的圈禁範圍；模組對外只交出行為，不交出金鑰。
export { createDefaultProbe, createKeyProvider, createKeyVault } from "./keyVault";
export {
  createIndexedDbCryptoKeyStore,
  createKeychainStorage,
  createMemoryStorage,
  createWebCryptoLocalStorage,
} from "./storage";
export { KEY_VERDICT_MESSAGES, REDACTED_KEY, maskKeyShapes } from "./verdictMessages";
export type {
  CryptoKeyStore,
  KeychainPluginLike,
  KeyProbe,
  KeyStorage,
  KeyVault,
  KeyVaultOptions,
  ProbeOutcome,
  ValidateResult,
} from "./types";
