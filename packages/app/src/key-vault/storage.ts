// T-20 三種儲存層（02-components §3.10）：
//   memory＝桌機「只記這次」；webcrypto＝桌機「記住我」（AES-GCM 包裝後進 localStorage，
//   明白告知比鑰匙圈弱——2026-07-10 拍板六項連帶表態第 1 條）；keychain＝iPad 鑰匙圈。
// 三者都只搬運序列化字串，金鑰語意（驗證狀態等）由 keyVault.ts 負責。
import type { CryptoKeyStore, KeychainPluginLike, KeyStorage } from "./types";

const STORAGE_SLOT = "jarvis.keyVault.v1";
const KEYCHAIN_SLOT = "jarvis.apiKey";
/** 解鎖時才可讀、綁定本機不進 iCloud 備份（FR-16）。 */
const KEYCHAIN_ACCESSIBILITY = "whenUnlockedThisDeviceOnly";

/** 只記這次：值只活在閉包，關掉分頁或 app 即消失。 */
export function createMemoryStorage(): KeyStorage {
  let value: string | null = null;
  return {
    load: async () => value,
    save: async (v) => {
      value = v;
    },
    remove: async () => {
      value = null;
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

// 回傳型別明綁 ArrayBuffer（非 ArrayBufferLike）：TS 5.9 起 WebCrypto 的 BufferSource
// 不收 SharedArrayBuffer 背書的 view，這裡的建構方式保證是一般 ArrayBuffer。
function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export interface WebCryptoStorageOptions {
  storageArea?: Storage;
  cryptoKeyStore?: CryptoKeyStore;
  cryptoApi?: Crypto;
}

/** 純記憶體的 Storage 替身：介面同 localStorage，值只活在閉包、重載即消失。 */
function createMemoryStorageArea(): Storage {
  const map = new Map<string, string>();
  return {
    get length(): number {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

/**
 * 預設儲存區的安全取得（B2 追修，2026-07-15）：瀏覽器封鎖網站資料時，連 localStorage
 * 「屬性存取本身」都會拋 SecurityError——這發生在組裝層 render 期間，等於整個 app
 * 開場白畫面。摸不到就退純記憶體替身：「記住我」這次降級成只記本場（密文只活在
 * 記憶體），app 照常可用；留一筆 console.warn，不靜默吞掉。
 */
function safeDefaultStorageArea(): Storage {
  try {
    return globalThis.localStorage;
  } catch (err) {
    console.warn("[jarvis] 瀏覽器封鎖網站資料，金鑰「記住我」這次只記在記憶體", err);
    return createMemoryStorageArea();
  }
}

/**
 * 記住我：AES-GCM(256) 加密後存 localStorage，包裝鑰匙存 IndexedDB（不可匯出）。
 * 誠實界線：這擋得住「翻 localStorage 的旁人與外掛」，擋不住能跑任意程式碼的同源攻擊，
 * 強度低於 iPad 鑰匙圈——設定頁文案要明講（T-24）。
 * fail-closed：密文解不開（被竄改、鑰匙遺失）一律回 null 並清掉壞條目，不回傳壞資料。
 */
export function createWebCryptoLocalStorage(opts: WebCryptoStorageOptions = {}): KeyStorage {
  const area = opts.storageArea ?? safeDefaultStorageArea();
  const keyStore = opts.cryptoKeyStore ?? createIndexedDbCryptoKeyStore();
  const crypto = opts.cryptoApi ?? globalThis.crypto;

  async function ensureWrapKey(): Promise<CryptoKey> {
    const existing = await keyStore.load();
    if (existing) return existing;
    const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    await keyStore.save(fresh as CryptoKey);
    return fresh as CryptoKey;
  }

  return {
    async save(v: string): Promise<void> {
      const wrapKey = await ensureWrapKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        wrapKey,
        new TextEncoder().encode(v),
      );
      area.setItem(STORAGE_SLOT, `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`);
    },
    async load(): Promise<string | null> {
      const entry = area.getItem(STORAGE_SLOT);
      if (entry === null) return null;
      try {
        const [ivB64, cipherB64] = entry.split(".");
        const wrapKey = await keyStore.load();
        if (!wrapKey || !ivB64 || !cipherB64) throw new Error("wrap key or entry shape missing");
        const plain = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: base64ToBytes(ivB64) },
          wrapKey,
          base64ToBytes(cipherB64),
        );
        return new TextDecoder().decode(plain);
      } catch {
        area.removeItem(STORAGE_SLOT); // fail-closed：解不開就清掉，讓使用者重新輸入
        return null;
      }
    },
    async remove(): Promise<void> {
      area.removeItem(STORAGE_SLOT);
    },
  };
}

/**
 * 包裝鑰匙的 IndexedDB 持久層（瀏覽器真實作；單元測試注入記憶體假件）。
 * CryptoKey 物件可被 structured clone 直接入庫，且 extractable 為 false——
 * 鑰匙材料本身永遠讀不出來，只能拿來加解密。
 */
export function createIndexedDbCryptoKeyStore(): CryptoKeyStore {
  const DB_NAME = "jarvis-key-vault";
  const STORE = "wrap-keys";
  const RECORD = "primary";

  function openDb(): Promise<IDBDatabase> {
    return new Promise((resolvePromise, rejectPromise) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolvePromise(req.result);
      req.onerror = () => rejectPromise(req.error);
    });
  }

  async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await openDb();
    try {
      return await new Promise<T>((resolvePromise, rejectPromise) => {
        const req = run(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolvePromise(req.result);
        req.onerror = () => rejectPromise(req.error);
      });
    } finally {
      db.close();
    }
  }

  return {
    load: () =>
      withStore<CryptoKey | undefined>("readonly", (s) => s.get(RECORD)).then((v) => v ?? null),
    save: (key) => withStore("readwrite", (s) => s.put(key, RECORD)).then(() => undefined),
    remove: () => withStore("readwrite", (s) => s.delete(RECORD)).then(() => undefined),
  };
}

/** iPad 鑰匙圈：經注入的外掛介面存取，accessibility 固定 whenUnlockedThisDeviceOnly。 */
export function createKeychainStorage(plugin: KeychainPluginLike): KeyStorage {
  return {
    load: async () => (await plugin.get({ key: KEYCHAIN_SLOT })).value ?? null,
    save: async (v) =>
      plugin.set({ key: KEYCHAIN_SLOT, value: v, accessibility: KEYCHAIN_ACCESSIBILITY }),
    remove: async () => plugin.remove({ key: KEYCHAIN_SLOT }),
  };
}
