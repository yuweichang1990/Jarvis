// X-01：組裝點唯一出口 resolvePlatformServices 的測試。
// web 回完整插頭；ios/android 已由 X-02 真接線；windows 已由 X-03 真接線
// （橋缺席時仍 fail-closed 拋錯，不裝正常）。
import { describe, expect, it } from "vitest";
import { resolvePlatformServices } from "../../src/platform";
import { createCapacitorPlatformServices } from "../../src/platform/capacitor";
import { createDesktopPlatformServices } from "../../src/platform/desktop";

describe("resolvePlatformServices", () => {
  it("web：回完整 PlatformServices（七法 fs、金鑰儲存、caps 全弱、無原生外掛）", () => {
    const s = resolvePlatformServices({});
    expect(s.platform).toBe("web");
    for (const method of ["writeFile", "rename", "mkdir", "deleteFile", "readdir", "readFile", "stat"] as const) {
      expect(typeof s.fs[method]).toBe("function");
    }
    expect(typeof s.keyStorage.load).toBe("function");
    expect(typeof s.keyStorage.save).toBe("function");
    expect(typeof s.keyStorage.remove).toBe("function");
    expect(s.speechPlugin).toBeNull();
    expect(s.share).toBeNull();
    expect(s.revealInFolder).toBeNull();
    expect(s.caps).toEqual({
      realFileSystem: false,
      secureKeyStore: false,
      nativeVoice: false,
      share: false,
      revealInFolder: false,
    });
  });

  it("node 環境（無 window）下 speechWindow 為 null，web 語音留給執行期能力偵測", () => {
    const s = resolvePlatformServices({});
    expect(s.speechWindow).toBeNull();
  });

  it("ios / android：X-02 已接線，回完整原生 PlatformServices（caps 原生四強、無桌面能力）", () => {
    for (const platform of ["ios", "android"] as const) {
      const s = resolvePlatformServices({ Capacitor: { getPlatform: () => platform } });
      expect(s.platform).toBe(platform);
      for (const method of ["writeFile", "rename", "mkdir", "deleteFile", "readdir", "readFile", "stat"] as const) {
        expect(typeof s.fs[method]).toBe("function");
      }
      expect(typeof s.keyStorage.load).toBe("function");
      expect(s.speechPlugin).not.toBeNull();
      expect(s.speechWindow).toBeNull();
      expect(s.share).not.toBeNull();
      expect(s.revealInFolder).toBeNull();
      expect(s.caps).toEqual({
        realFileSystem: true,
        secureKeyStore: true,
        nativeVoice: true,
        share: true,
        revealInFolder: false,
      });
    }
    expect(createCapacitorPlatformServices("ios").platform).toBe("ios");
  });

  it("windows：X-03 已接線——有橋回完整桌面服務，無橋仍 fail-closed 拋錯", () => {
    // 無橋（preload 未注入）：明確拋錯，不裝正常
    expect(() => createDesktopPlatformServices()).toThrow(/找不到桌面橋/);

    // 有橋：回完整 PlatformServices（橋方法僅需存在，建構期不會被呼叫）
    const noop = async () => ({ ok: true as const, value: null });
    const fakeBridge = {
      platform: "windows",
      fs: {
        writeFile: noop,
        rename: noop,
        mkdir: noop,
        deleteFile: noop,
        readdir: noop,
        readFile: noop,
        stat: noop,
      },
      secureStore: { load: noop, save: noop, remove: noop },
      pickFolder: noop,
      revealInFolder: noop,
    };
    const g = globalThis as { jarvisDesktop?: unknown };
    g.jarvisDesktop = fakeBridge;
    try {
      const s = resolvePlatformServices({ jarvisDesktop: fakeBridge });
      expect(s.platform).toBe("windows");
      for (const method of ["writeFile", "rename", "mkdir", "deleteFile", "readdir", "readFile", "stat"] as const) {
        expect(typeof s.fs[method]).toBe("function");
      }
      expect(s.speechPlugin).toBeNull();
      expect(s.speechWindow).toBeNull(); // Windows 不掛 Web Speech——語音誠實降級
      expect(s.share).toBeNull();
      expect(s.revealInFolder).not.toBeNull();
      expect(s.caps).toEqual({
        realFileSystem: true,
        secureKeyStore: true,
        nativeVoice: false,
        share: false,
        revealInFolder: true,
      });
    } finally {
      delete g.jarvisDesktop;
    }
  });
});
