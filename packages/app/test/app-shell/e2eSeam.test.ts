// @vitest-environment jsdom
// e2e 測試縫的啟用閘門（T-25 審查 M3）：這是全案關鍵安全邊界——
// 「?e2e=1 查詢參數」與「window.__jarvisE2E 注入腳本」兩個條件都成立才啟用，
// 其餘三種組合一律不啟用（一般使用者與正式環境永遠湊不齊兩者）。
import { afterEach, describe, expect, it } from "vitest";
import { e2eSeamActive } from "../../src/app-shell/e2eSeam";

function setSearch(search: string): void {
  window.history.replaceState(null, "", search === "" ? "/" : `/?${search}`);
}

function setScript(present: boolean): void {
  if (present) {
    (window as unknown as { __jarvisE2E?: unknown }).__jarvisE2E = { turns: [] };
  } else {
    delete (window as unknown as { __jarvisE2E?: unknown }).__jarvisE2E;
  }
}

afterEach(() => {
  setSearch("");
  setScript(false);
});

describe("e2eSeamActive：查詢參數與注入腳本都齊才啟用", () => {
  it("兩者皆備 → 啟用", () => {
    setSearch("e2e=1");
    setScript(true);
    expect(e2eSeamActive()).toBe(true);
  });

  it("只有查詢參數、沒有注入腳本 → 不啟用", () => {
    setSearch("e2e=1");
    setScript(false);
    expect(e2eSeamActive()).toBe(false);
  });

  it("只有注入腳本、沒有查詢參數 → 不啟用", () => {
    setSearch("");
    setScript(true);
    expect(e2eSeamActive()).toBe(false);
  });

  it("兩者皆無 → 不啟用（一般使用者的情況）", () => {
    setSearch("");
    setScript(false);
    expect(e2eSeamActive()).toBe(false);
  });

  it("查詢參數值不是 1（e2e=true）→ 不啟用", () => {
    setSearch("e2e=true");
    setScript(true);
    expect(e2eSeamActive()).toBe(false);
  });
});
