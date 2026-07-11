// X-01：平台偵測的單元測試。detect.ts 的鐵律是「零 import、全走 window 全域」——
// 所以它必須是能接受注入 win 的純函式，這裡全部用假全域物件驗證。
import { describe, expect, it } from "vitest";
import { detectPlatform } from "../../src/platform/detect";

describe("detectPlatform（零 import、只讀 window 全域）", () => {
  it("window 上有 jarvisDesktop 橋 → windows", () => {
    expect(detectPlatform({ jarvisDesktop: {} })).toBe("windows");
  });

  it("原生殼注入的 Capacitor 全域 getPlatform → ios / android", () => {
    expect(detectPlatform({ Capacitor: { getPlatform: () => "ios" } })).toBe("ios");
    expect(detectPlatform({ Capacitor: { getPlatform: () => "android" } })).toBe("android");
  });

  it("Capacitor 回報 web 或形狀不對 → web（不猜、不裝原生）", () => {
    expect(detectPlatform({ Capacitor: { getPlatform: () => "web" } })).toBe("web");
    expect(detectPlatform({ Capacitor: {} })).toBe("web");
    expect(detectPlatform({})).toBe("web");
  });

  it("desktop 橋優先於 Capacitor 全域（Electron 裡不可能同時是原生殼）", () => {
    expect(
      detectPlatform({ jarvisDesktop: {}, Capacitor: { getPlatform: () => "ios" } }),
    ).toBe("windows");
  });

  it("不給 win 參數時讀 globalThis（node 測試環境無任何橋 → web）", () => {
    expect(detectPlatform()).toBe("web");
  });
});
