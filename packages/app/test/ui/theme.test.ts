// 佈景主題決定性核心測試（決策 2026-07-12 revoke-theme-exemption）：
// resolveTheme 六格真值表、無 matchMedia 環境的保守保底、TOKENS 值全是 CSS 變數引用。
// 本檔跑 node 環境（無 window）——恰好驗證「沒有 matchMedia 就回 false／空解除函式」。
import { describe, expect, it } from "vitest";
import {
  prefersDarkScheme,
  prefersReducedMotion,
  resolveTheme,
  watchSystemDark,
  TOKENS,
} from "../../src/ui/theme";

describe("resolveTheme 六格真值表（純函式）", () => {
  it.each([
    ["light", false, "light"],
    ["light", true, "light"],
    ["dark", false, "dark"],
    ["dark", true, "dark"],
    ["system", false, "light"],
    ["system", true, "dark"],
  ] as const)("appearance=%s、系統偏深=%s → %s", (appearance, systemDark, expected) => {
    expect(resolveTheme(appearance, systemDark)).toBe(expected);
  });
});

describe("無 matchMedia 環境（node／jsdom 無實作）的保守保底", () => {
  it("prefersDarkScheme 回 false（淺色保底）", () => {
    expect(prefersDarkScheme()).toBe(false);
  });

  it("prefersReducedMotion 回 false", () => {
    expect(prefersReducedMotion()).toBe(false);
  });

  it("watchSystemDark 回可呼叫的空解除函式、不炸", () => {
    const cleanup = watchSystemDark(() => undefined);
    expect(typeof cleanup).toBe("function");
    expect(() => cleanup()).not.toThrow();
  });
});

describe("TOKENS 元件層常數", () => {
  it("每個值都是 CSS 變數引用（實際色碼住 tokens.css，元件不寫死色碼）", () => {
    for (const [name, value] of Object.entries(TOKENS)) {
      expect(value, `TOKENS.${name}`).toMatch(/^var\(--[a-z0-9-]+\)$/);
    }
  });
});
