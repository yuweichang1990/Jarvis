// capacitor 插頭：金鑰安全儲存轉接（X-02，規劃 §4.4）。
//
// 選型（2026-07-11）：@aparajita/capacitor-secure-storage ^7.1.6。
// 理由：Capacitor 7 相容（7.1.x 版本線）、同一外掛同時支援 iOS Keychain 與 Android
// Keystore、且提供逐項 KeychainAccess 控制（含 whenUnlockedThisDeviceOnly——解鎖時
// 才可讀、不隨 iCloud 備份離開本機，正中 FR-16 的隱私承諾）與 iCloud 同步開關
// （本 app 一律傳 sync=false）。候選 capacitor-secure-storage-plugin 的 Cap 7 相容線
// （0.12.0）沒有逐項存取層級控制，落選。換外掛只需改本檔與 index.ts 的接線。
//
// 本檔不 import 真外掛（集中在 index.ts 邊緣）：吃一個結構相符的外掛物件與一個
// 「存取層級翻譯函式」（accessibility 字串 → 外掛的 KeychainAccess 列舉值），
// 輸出 key-vault 的 KeychainPluginLike 形狀（結構鏡像，平台層不反向 import 功能模組；
// key-vault 的 createKeychainStorage 會固定傳 accessibility=whenUnlockedThisDeviceOnly）。

/** @aparajita/capacitor-secure-storage 的最小結構視圖（僅列用到的三法）。 */
export interface AparajitaSecureStorageLike {
  /** get(key, convertDate, sync)：查無此鍵回 null（不丟錯）。 */
  get(key: string, convertDate?: boolean, sync?: boolean): Promise<unknown>;
  /** set(key, data, convertDate, sync, access)：access 控制鑰匙圈存取層級。 */
  set(key: string, data: string, convertDate?: boolean, sync?: boolean, access?: unknown): Promise<void>;
  /** remove(key, sync)：回傳是否真的有刪到（本轉接不使用回傳值）。 */
  remove(key: string, sync?: boolean): Promise<boolean>;
}

/** key-vault KeychainPluginLike 的結構鏡像（那邊是正典，這裡不 import 以守分層）。 */
export interface KeychainPluginShape {
  set(opts: { key: string; value: string; accessibility: string }): Promise<void>;
  get(opts: { key: string }): Promise<{ value: string | null }>;
  remove(opts: { key: string }): Promise<void>;
}

/**
 * 把 aparajita 外掛包成 KeychainPluginLike 形狀。
 * translateAccess：把 accessibility 字串翻成外掛的 KeychainAccess 列舉值（翻譯表住在
 * index.ts——那裡才准 import 真外掛；查無對應層級要丟錯，fail-closed 不默默降級）。
 */
export function createAparajitaKeychainAdapter(
  plugin: AparajitaSecureStorageLike,
  translateAccess: (accessibility: string) => unknown,
): KeychainPluginShape {
  return {
    async set(opts) {
      // sync=false：金鑰絕不進 iCloud 鑰匙圈（FR-16）。convertDate=false：值是純字串。
      await plugin.set(opts.key, opts.value, false, false, translateAccess(opts.accessibility));
    },
    async get(opts) {
      const raw = await plugin.get(opts.key, false, false);
      return { value: typeof raw === "string" ? raw : null };
    },
    async remove(opts) {
      await plugin.remove(opts.key, false);
    },
  };
}
