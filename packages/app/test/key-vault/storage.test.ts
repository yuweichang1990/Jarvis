// T-20 儲存層測試：session-only 記憶體、WebCrypto AES-GCM 包裝 localStorage、
// Keychain 注入介面（原生外掛接線留待真機階段，這裡鎖介面契約與 accessibility 設定）。
import { describe, expect, it } from "vitest";

import {
  createKeychainStorage,
  createMemoryStorage,
  createWebCryptoLocalStorage,
} from "../../src/key-vault";
import type { KeychainPluginLike } from "../../src/key-vault";

const SECRET = ["sk", "ant"].join("-") + "-api03-storage-roundtrip";

function fakeStorageArea(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

function fakeCryptoKeyStore() {
  let stored: CryptoKey | null = null;
  return {
    load: async () => stored,
    save: async (k: CryptoKey) => {
      stored = k;
    },
    remove: async () => {
      stored = null;
    },
  };
}

describe("createMemoryStorage（只記這次）", () => {
  it("save 後 load 取回，remove 後為 null", async () => {
    const s = createMemoryStorage();
    expect(await s.load()).toBeNull();
    await s.save("value-1");
    expect(await s.load()).toBe("value-1");
    await s.remove();
    expect(await s.load()).toBeNull();
  });
});

describe("createWebCryptoLocalStorage（記住我：AES-GCM 包裝）", () => {
  it("save 後 localStorage 內只有密文，不含明文", async () => {
    const area = fakeStorageArea();
    const s = createWebCryptoLocalStorage({ storageArea: area, cryptoKeyStore: fakeCryptoKeyStore() });
    await s.save(SECRET);
    let sawPlaintext = false;
    for (let i = 0; i < area.length; i += 1) {
      const v = area.getItem(area.key(i) as string) ?? "";
      if (v.includes(SECRET)) sawPlaintext = true;
    }
    expect(sawPlaintext).toBe(false);
  });

  it("同一把包裝鑰匙可解回原文（重啟情境：同 keyStore、新 adapter 實例）", async () => {
    const area = fakeStorageArea();
    const keyStore = fakeCryptoKeyStore();
    const s1 = createWebCryptoLocalStorage({ storageArea: area, cryptoKeyStore: keyStore });
    await s1.save(SECRET);
    const s2 = createWebCryptoLocalStorage({ storageArea: area, cryptoKeyStore: keyStore });
    expect(await s2.load()).toBe(SECRET);
  });

  it("密文被竄改時 fail-closed：load 回 null 並清掉壞條目，不回傳壞資料", async () => {
    const area = fakeStorageArea();
    const keyStore = fakeCryptoKeyStore();
    const s = createWebCryptoLocalStorage({ storageArea: area, cryptoKeyStore: keyStore });
    await s.save(SECRET);
    const slot = area.key(0) as string;
    area.setItem(slot, `${area.getItem(slot)}AAAA`);
    expect(await s.load()).toBeNull();
    expect(area.getItem(slot)).toBeNull();
  });

  it("remove 後 load 為 null", async () => {
    const area = fakeStorageArea();
    const s = createWebCryptoLocalStorage({ storageArea: area, cryptoKeyStore: fakeCryptoKeyStore() });
    await s.save(SECRET);
    await s.remove();
    expect(await s.load()).toBeNull();
  });
});

describe("createKeychainStorage（iPad 鑰匙圈，注入介面）", () => {
  function fakePlugin() {
    const calls: { set: Array<Record<string, unknown>> } = { set: [] };
    let value: string | null = null;
    const plugin: KeychainPluginLike = {
      set: async (opts) => {
        calls.set.push(opts as unknown as Record<string, unknown>);
        value = opts.value;
      },
      get: async () => ({ value }),
      remove: async () => {
        value = null;
      },
    };
    return { plugin, calls };
  }

  it("set 時 accessibility 必為 whenUnlockedThisDeviceOnly（不進 iCloud、鎖定時不可讀）", async () => {
    const { plugin, calls } = fakePlugin();
    const s = createKeychainStorage(plugin);
    await s.save("value-2");
    expect(calls.set).toHaveLength(1);
    expect(calls.set[0].accessibility).toBe("whenUnlockedThisDeviceOnly");
  });

  it("save 後 load 取回，remove 後為 null", async () => {
    const { plugin } = fakePlugin();
    const s = createKeychainStorage(plugin);
    await s.save("value-3");
    expect(await s.load()).toBe("value-3");
    await s.remove();
    expect(await s.load()).toBeNull();
  });
});
