// X-02：aparajita secure-storage 轉接層的單元測試（假外掛全覆蓋）。
// 驗三件事：值的往返、iCloud 同步一律關（sync=false，FR-16）、存取層級翻譯有被傳到外掛。
import { describe, expect, it } from "vitest";
import type { AparajitaSecureStorageLike } from "../../src/platform/capacitor/keyStorage";
import { createAparajitaKeychainAdapter } from "../../src/platform/capacitor/keyStorage";

interface RecordedSet {
  key: string;
  data: string;
  convertDate?: boolean;
  sync?: boolean;
  access?: unknown;
}

function createFakePlugin() {
  const store = new Map<string, string>();
  const setCalls: RecordedSet[] = [];
  const removeCalls: Array<{ key: string; sync?: boolean }> = [];
  const plugin: AparajitaSecureStorageLike = {
    async get(key) {
      return store.has(key) ? store.get(key)! : null;
    },
    async set(key, data, convertDate, sync, access) {
      setCalls.push({ key, data, convertDate, sync, access });
      store.set(key, data);
    },
    async remove(key, sync) {
      removeCalls.push({ key, sync });
      return store.delete(key);
    },
  };
  return { plugin, setCalls, removeCalls };
}

describe("createAparajitaKeychainAdapter", () => {
  it("set → get 往返一致；get 查無此鍵回 { value: null }（不丟錯）", async () => {
    const { plugin } = createFakePlugin();
    const adapter = createAparajitaKeychainAdapter(plugin, (a) => `access:${a}`);
    expect((await adapter.get({ key: "slot" })).value).toBeNull();
    await adapter.set({ key: "slot", value: "sealed-record", accessibility: "whenUnlockedThisDeviceOnly" });
    expect((await adapter.get({ key: "slot" })).value).toBe("sealed-record");
  });

  it("set 一律 sync=false（金鑰不進 iCloud），且存取層級經翻譯函式傳給外掛", async () => {
    const { plugin, setCalls } = createFakePlugin();
    const adapter = createAparajitaKeychainAdapter(plugin, (a) => `access:${a}`);
    await adapter.set({ key: "slot", value: "v", accessibility: "whenUnlockedThisDeviceOnly" });
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0].sync).toBe(false);
    expect(setCalls[0].convertDate).toBe(false);
    expect(setCalls[0].access).toBe("access:whenUnlockedThisDeviceOnly");
  });

  it("翻譯函式丟錯（未知層級）→ set 失敗且外掛未被呼叫（fail-closed，不默默降級）", async () => {
    const { plugin, setCalls } = createFakePlugin();
    const adapter = createAparajitaKeychainAdapter(plugin, () => {
      throw new Error("未知層級");
    });
    await expect(adapter.set({ key: "k", value: "v", accessibility: "bogus" })).rejects.toThrow("未知層級");
    expect(setCalls).toHaveLength(0);
  });

  it("remove 傳 sync=false 並吃掉外掛的 boolean 回傳（口的形狀是 void）", async () => {
    const { plugin, removeCalls } = createFakePlugin();
    const adapter = createAparajitaKeychainAdapter(plugin, (a) => a);
    await adapter.set({ key: "k", value: "v", accessibility: "whenUnlocked" });
    await expect(adapter.remove({ key: "k" })).resolves.toBeUndefined();
    expect(removeCalls).toEqual([{ key: "k", sync: false }]);
  });

  it("get 拿到非字串（外掛被別人塞了物件）→ 視為無效回 null，不把垃圾往上傳", async () => {
    const plugin: AparajitaSecureStorageLike = {
      async get() {
        return { unexpected: true };
      },
      async set() {},
      async remove() {
        return false;
      },
    };
    const adapter = createAparajitaKeychainAdapter(plugin, (a) => a);
    expect((await adapter.get({ key: "k" })).value).toBeNull();
  });
});
