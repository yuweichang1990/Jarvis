// 跨套件鏡射防線（審查 G1-5）：core 的 TurnErrorKind 必須與 app 的 ApiErrorKind
// 是同一組分類值——core 不得 import app，兩邊各自宣告（errorCopy.ts 檔頭與
// docs/decisions/2026-07-12-error-plain-language-layer.md），一致性靠本測試鎖住。
// 只有 app 能同時看見兩個型別，所以鏡射測試住這裡（app→core 方向合法）。
//
// 兩個 identity Record 是「編譯期」防線：任一側加值、刪值、改名，這個檔案會直接
// TS 編譯失敗；執行期斷言把鍵集合再鎖一次，留下可讀的失敗訊息。
import { describe, expect, it } from "vitest";
import type { TurnErrorKind } from "jarvis-core/src/engine";
import type { ApiErrorKind } from "../src/api-client";

const CORE_MIRROR_OF_APP: Record<ApiErrorKind, TurnErrorKind> = {
  auth: "auth",
  network: "network",
  quota: "quota",
  rate_limited: "rate_limited",
  other: "other",
};

const APP_MIRROR_OF_CORE: Record<TurnErrorKind, ApiErrorKind> = {
  auth: "auth",
  network: "network",
  quota: "quota",
  rate_limited: "rate_limited",
  other: "other",
};

describe("TurnErrorKind ↔ ApiErrorKind 鏡射（G1-5）", () => {
  it("兩邊分類值集合完全一致（identity 映射雙向成立）", () => {
    for (const [key, value] of Object.entries(CORE_MIRROR_OF_APP)) expect(value).toBe(key);
    for (const [key, value] of Object.entries(APP_MIRROR_OF_CORE)) expect(value).toBe(key);
    expect(Object.keys(CORE_MIRROR_OF_APP).sort()).toEqual(Object.keys(APP_MIRROR_OF_CORE).sort());
  });
});
