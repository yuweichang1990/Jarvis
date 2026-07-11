// X-02：capacitor 插頭組裝層（index.ts）——真外掛模組載入＋caps 與服務形狀。
// 這檔會 import 真外掛（registerPlugin 產生的 proxy，node 下可載入、不需原生橋）。
import { describe, expect, it } from "vitest";
import { createCapacitorPlatformServices } from "../../src/platform/capacitor";
import { createCapacitorShare, type CapacitorSharePluginLike } from "../../src/platform/capacitor/share";

describe("createCapacitorPlatformServices", () => {
  it("ios 與 android：回完整原生服務（caps 四強、speechWindow 與 revealInFolder 為 null）", () => {
    for (const platform of ["ios", "android"] as const) {
      const s = createCapacitorPlatformServices(platform);
      expect(s.platform).toBe(platform);
      for (const method of ["writeFile", "rename", "mkdir", "deleteFile", "readdir", "readFile", "stat"] as const) {
        expect(typeof s.fs[method]).toBe("function");
      }
      expect(typeof s.keyStorage.load).toBe("function");
      expect(typeof s.keyStorage.save).toBe("function");
      expect(typeof s.keyStorage.remove).toBe("function");
      expect(s.speechPlugin).not.toBeNull();
      expect(typeof s.speechPlugin?.available).toBe("function");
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
  });
});

describe("createCapacitorShare", () => {
  it("canShare 與 share 直通外掛", async () => {
    const calls: unknown[] = [];
    const plugin: CapacitorSharePluginLike = {
      async canShare() {
        calls.push("canShare");
        return { value: true };
      },
      async share(options) {
        calls.push(options);
        return { activityType: "fake" };
      },
    };
    const port = createCapacitorShare(plugin);
    expect((await port.canShare()).value).toBe(true);
    expect((await port.share({ title: "卷宗" })).activityType).toBe("fake");
    expect(calls).toEqual(["canShare", { title: "卷宗" }]);
  });
});
