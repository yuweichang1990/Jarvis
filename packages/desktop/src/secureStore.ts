// 橋的金鑰面核心（X-03，規劃 §4.4）：純邏輯、加密器與檔案 I/O 可注入。
// 白話：金鑰用 Electron safeStorage 加密（Windows 底層是 DPAPI——綁定登入帳戶的
// 系統加密，換人登入或把硬碟搬走都解不開），密文落在 app 資料目錄的一個小檔。
// fail-closed：加密不可用（極少數環境）就拒存，絕不落明文。
import { bridgeFail, bridgeOk, type BridgeResult, type BridgeSecureStoreApi } from "./protocol";

export interface SecureStoreDeps {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Uint8Array;
  decryptString(cipher: Uint8Array): string;
  readCipher(): Promise<Uint8Array | null>;
  writeCipher(cipher: Uint8Array): Promise<void>;
  removeCipher(): Promise<void>;
}

export function createSecureStoreCore(deps: SecureStoreDeps): BridgeSecureStoreApi {
  async function guarded<T>(fn: () => Promise<BridgeResult<T>>): Promise<BridgeResult<T>> {
    try {
      return await fn();
    } catch (err) {
      return bridgeFail("IO", err instanceof Error ? err.message : String(err));
    }
  }

  return {
    load: () =>
      guarded(async () => {
        const cipher = await deps.readCipher();
        if (cipher === null) return bridgeOk<string | null>(null);
        if (!deps.isEncryptionAvailable()) {
          return bridgeFail("ENCRYPTION_UNAVAILABLE", "系統加密（DPAPI）不可用，無法解密既存金鑰。");
        }
        return bridgeOk<string | null>(deps.decryptString(cipher));
      }),
    save: (value: string) =>
      guarded(async () => {
        if (typeof value !== "string" || value.length === 0) {
          return bridgeFail("IO", "金鑰內容為空，拒存。");
        }
        if (!deps.isEncryptionAvailable()) {
          return bridgeFail("ENCRYPTION_UNAVAILABLE", "系統加密（DPAPI）不可用，拒絕以明文保存金鑰（fail-closed）。");
        }
        await deps.writeCipher(deps.encryptString(value));
        return bridgeOk(null);
      }),
    remove: () =>
      guarded(async () => {
        await deps.removeCipher();
        return bridgeOk(null);
      }),
  };
}
