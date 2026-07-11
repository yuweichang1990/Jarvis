// 金鑰面核心的單元測試：可注入的假加密器＋記憶體密文，重點驗證 fail-closed
// （系統加密不可用時拒存、拒解，絕不落明文），以及存取往返與清除語意。
import { describe, expect, it } from "vitest";
import { createSecureStoreCore, type SecureStoreDeps } from "../src/secureStore";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** 假加密器：加密只是加上 ENC: 前綴（可逆、可觀察「是否為明文」）；密文存記憶體。 */
function makeDeps(overrides: Partial<SecureStoreDeps> = {}): SecureStoreDeps & { peekCipher(): Uint8Array | null } {
  let stored: Uint8Array | null = null;
  const base: SecureStoreDeps = {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => enc.encode(`ENC:${plain}`),
    decryptString: (cipher) => dec.decode(cipher).replace(/^ENC:/, ""),
    readCipher: async () => stored,
    writeCipher: async (cipher) => {
      stored = cipher;
    },
    removeCipher: async () => {
      stored = null;
    },
  };
  const deps = { ...base, ...overrides };
  return { ...deps, peekCipher: () => stored };
}

describe("secureStore 核心：fail-closed 與存取往返", () => {
  it("save→load 往返：存入的金鑰能原樣解密讀回", async () => {
    const deps = makeDeps();
    const store = createSecureStoreCore(deps);
    expect(await store.save("sk-test-material")).toMatchObject({ ok: true });
    // 落地的是密文（有 ENC: 前綴），不是明文
    expect(dec.decode(deps.peekCipher()!)).toBe("ENC:sk-test-material");
    expect(await store.load()).toEqual({ ok: true, value: "sk-test-material" });
  });

  it("紅案例：加密不可用時拒存，且絕不落明文（fail-closed）", async () => {
    let wrote = false;
    const deps = makeDeps({
      isEncryptionAvailable: () => false,
      writeCipher: async () => {
        wrote = true;
      },
    });
    const store = createSecureStoreCore(deps);
    const r = await store.save("sk-should-not-persist");
    expect(r).toMatchObject({ ok: false, code: "ENCRYPTION_UNAVAILABLE" });
    expect(wrote).toBe(false); // 完全沒寫入，遑論明文
    expect(deps.peekCipher()).toBeNull();
  });

  it("紅案例：空金鑰拒存", async () => {
    const store = createSecureStoreCore(makeDeps());
    expect(await store.save("")).toMatchObject({ ok: false, code: "IO" });
  });

  it("load：沒有既存密文 → ok null（不是錯誤）", async () => {
    const store = createSecureStoreCore(makeDeps());
    expect(await store.load()).toEqual({ ok: true, value: null });
  });

  it("紅案例：有密文但加密不可用 → 拒解（不硬猜、不吐明文）", async () => {
    const deps = makeDeps();
    // 先在加密可用時存入，再切成不可用
    await createSecureStoreCore(deps).save("sk-locked");
    const lockedStore = createSecureStoreCore({ ...deps, isEncryptionAvailable: () => false });
    expect(await lockedStore.load()).toMatchObject({ ok: false, code: "ENCRYPTION_UNAVAILABLE" });
  });

  it("remove：清掉密文後 load 回 null", async () => {
    const deps = makeDeps();
    const store = createSecureStoreCore(deps);
    await store.save("sk-temp");
    expect(await store.remove()).toMatchObject({ ok: true });
    expect(deps.peekCipher()).toBeNull();
    expect(await store.load()).toEqual({ ok: true, value: null });
  });

  it("加密器丟例外 → 收斂成 IO 失敗（不外漏堆疊、不當成功）", async () => {
    const deps = makeDeps({
      encryptString: () => {
        throw new Error("boom");
      },
    });
    const store = createSecureStoreCore(deps);
    expect(await store.save("sk-x")).toMatchObject({ ok: false, code: "IO" });
    expect(deps.peekCipher()).toBeNull();
  });
});
