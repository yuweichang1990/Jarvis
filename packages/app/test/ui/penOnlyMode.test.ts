// T-22 pen-only 設定解析（penOnlyMode）測試：把「開關 × 方案 a/b」的設定映成宿主要做的
// 兩件事（內建 penMode／宿主攔截），並保證兩者互斥（絕不同時生效，對應 spike 的互搶警告）。
// 另測「人動筆」判定 isHumanInkStart：哪種指標落墨算人要接手畫（觸發 AI 停筆中斷）。
import { describe, it, expect } from "vitest";
import {
  DEFAULT_PEN_ONLY,
  isHumanInkStart,
  resolvePenOnly,
  type PenOnlyApproach,
  type PenOnlyConfig,
} from "../../src/ui/penOnlyMode";

describe("resolvePenOnly", () => {
  it("預設設定：開啟＋方案 a（builtin）——只開內建 penMode，不開宿主攔截", () => {
    expect(DEFAULT_PEN_ONLY).toEqual({ enabled: true, approach: "builtin" });
    expect(resolvePenOnly(DEFAULT_PEN_ONLY)).toEqual({ builtinPenMode: true, hostInterception: false });
  });

  it("方案 b（host）：只開宿主攔截，不開內建 penMode", () => {
    expect(resolvePenOnly({ enabled: true, approach: "host" })).toEqual({
      builtinPenMode: false,
      hostInterception: true,
    });
  });

  it("關閉 pen-only：兩者都不開（手指可自由落墨）", () => {
    expect(resolvePenOnly({ enabled: false, approach: "builtin" })).toEqual({
      builtinPenMode: false,
      hostInterception: false,
    });
    expect(resolvePenOnly({ enabled: false, approach: "host" })).toEqual({
      builtinPenMode: false,
      hostInterception: false,
    });
  });

  it("互斥不變式：任何設定下內建 penMode 與宿主攔截不會同時為真", () => {
    const configs: PenOnlyConfig[] = [
      { enabled: true, approach: "builtin" },
      { enabled: true, approach: "host" },
      { enabled: false, approach: "builtin" },
      { enabled: false, approach: "host" },
    ];
    for (const config of configs) {
      const { builtinPenMode, hostInterception } = resolvePenOnly(config);
      expect(builtinPenMode && hostInterception).toBe(false);
    }
  });

  it("L1：非法 approach 退方案 a（fail-closed，保住 pen-only 防手掌），互斥仍成立", () => {
    const res = resolvePenOnly({ enabled: true, approach: "bogus" as unknown as PenOnlyApproach });
    expect(res).toEqual({ builtinPenMode: true, hostInterception: false });
    expect(res.builtinPenMode && res.hostInterception).toBe(false);
  });
});

describe("isHumanInkStart", () => {
  it("筆一律算落墨（不論 pen-only 開或關，人動筆就要接手）", () => {
    expect(isHumanInkStart("pen", true)).toBe(true);
    expect(isHumanInkStart("pen", false)).toBe(true);
  });

  it("滑鼠一律算落墨（桌機用滑鼠畫）", () => {
    expect(isHumanInkStart("mouse", true)).toBe(true);
    expect(isHumanInkStart("mouse", false)).toBe(true);
  });

  it("手指：pen-only 開時不算落墨（手指只平移縮放）、關時算落墨", () => {
    expect(isHumanInkStart("touch", true)).toBe(false);
    expect(isHumanInkStart("touch", false)).toBe(true);
  });

  it("未知指標型別比照手指（保守處理）", () => {
    expect(isHumanInkStart("", true)).toBe(false);
    expect(isHumanInkStart("", false)).toBe(true);
  });
});
