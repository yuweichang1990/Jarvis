// T-20 KeyVault 型別正典，逐欄對照 docs/devplan-app-v1/03-interfaces.md §4.3。
// 本目錄是全 repo 唯一允許持有金鑰明文的模組（tools/arch-guardrails 規則 c、d）。

/** 儲存層介面：值是序列化後的保管紀錄字串，儲存層不解讀內容。 */
export interface KeyStorage {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
  remove(): Promise<void>;
}

/**
 * iOS 鑰匙圈外掛的最小結構視圖（注入介面）。真機階段接上實際 Capacitor 外掛時，
 * 只需提供這三個方法的轉接；accessibility 由本模組固定傳 whenUnlockedThisDeviceOnly
 * （解鎖時才可讀、不隨 iCloud 備份離開本機——FR-16 的隱私承諾）。
 */
export interface KeychainPluginLike {
  set(opts: { key: string; value: string; accessibility: string }): Promise<void>;
  get(opts: { key: string }): Promise<{ value: string | null }>;
  remove(opts: { key: string }): Promise<void>;
}

/** WebCrypto 包裝鑰匙的持久層（真實作走 IndexedDB；測試注入記憶體假件）。 */
export interface CryptoKeyStore {
  load(): Promise<CryptoKey | null>;
  save(key: CryptoKey): Promise<void>;
  remove(): Promise<void>;
}

/**
 * 驗鑰結果分類：對映 05-flows §3.d 的分支＋兩個追補——rate_limited（429 速率限流，
 * 安全複審追補：與帳務性額度不足分開，免得誤導使用者去充值）與 empty（空輸入短路，
 * 探測不會回傳它，只有 validateKey 對空金鑰直接產生）。
 */
export type ProbeOutcome = "ok" | "auth" | "network" | "quota" | "rate_limited" | "empty" | "other";

/** 驗鑰探測函式：以最低成本呼叫（light 級、maxTokens 1）打一次官方 API。 */
export type KeyProbe = (key: string) => Promise<ProbeOutcome>;

/** validateKey 的回傳：valid 加白話訊息（正典簽名），verdict 是附加的機器可讀分類。 */
export interface ValidateResult {
  valid: boolean;
  message: string;
  verdict: ProbeOutcome;
}

export interface KeyVaultOptions {
  storage: KeyStorage;
  probe: KeyProbe;
}

/** 金鑰保管介面（03-interfaces §4.3 三介面＋設定頁需要的查詢與清除）。 */
export interface KeyVault {
  validateKey(k: string): Promise<ValidateResult>;
  setKey(k: string): Promise<void>;
  /** 僅供 ApiClient 發請求當場取用（arch 規則 d 圈禁呼叫點）；未驗證即丟 KeyMissingError。 */
  getKey(): Promise<string>;
  clearKey(): Promise<void>;
  hasKey(): boolean;
  hasKeyLoaded(): Promise<boolean>;
  isKeyValidated(): boolean;
}
