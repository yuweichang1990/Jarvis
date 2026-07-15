// 錯誤白話翻譯層（docs/decisions/2026-07-12-error-plain-language-layer.md）：
// 決定性純函式映射——五種分類各自對應一句拍板白話模板，未知分類 fail-closed 退 other。

import { describe, expect, it } from "vitest";
import { describeTurnError, type TurnErrorKind } from "../../src/engine/errorCopy";

const KINDS: TurnErrorKind[] = ["auth", "network", "quota", "rate_limited", "other"];

describe("describeTurnError：五種分類的拍板模板（一字不差）", () => {
  it("auth：金鑰驗證沒過", () => {
    expect(describeTurnError("auth")).toBe(
      "這句沒送成：金鑰驗證沒過。去設定頁重測一下金鑰，回來接著聊。",
    );
  });

  it("network：網路沒接上", () => {
    expect(describeTurnError("network")).toBe(
      "這句沒送成：網路沒接上。等連線恢復再送一次就好。",
    );
  });

  it("quota：帳戶額度用完", () => {
    expect(describeTurnError("quota")).toBe(
      "這句沒送成：你的帳戶額度用完了。補了額度再回來——卷宗都在，不會丟。",
    );
  });

  it("rate_limited：被暫時限流", () => {
    expect(describeTurnError("rate_limited")).toBe(
      "這句沒送成：請求太密集，被暫時限流。歇幾秒再送一次就好。",
    );
  });

  it("other：誠實通用句（原文在日誌）", () => {
    expect(describeTurnError("other")).toBe(
      "這句沒送成，原因我也說不準——原文記在日誌裡了。再試一次看看；一直失敗的話，換個時間再來，卷宗不會丟。",
    );
  });
});

describe("describeTurnError：fail-closed 與模板品質", () => {
  it("未知分類與未帶分類：一律退 other 誠實通用句", () => {
    const other = describeTurnError("other");
    expect(describeTurnError(undefined)).toBe(other);
    expect(describeTurnError("")).toBe(other);
    expect(describeTurnError("weird_kind")).toBe(other);
    expect(describeTurnError("overloaded")).toBe(other);
  });

  it("任何模板不夾英文 SDK 詞與金鑰樣式（must／error／401／sk-ant）", () => {
    for (const kind of KINDS) {
      const copy = describeTurnError(kind);
      expect(copy).not.toMatch(/must|error|401|sk-ant/i);
    }
  });

  it("決定性：同輸入永遠得到同一句", () => {
    for (const kind of KINDS) {
      expect(describeTurnError(kind)).toBe(describeTurnError(kind));
    }
  });
});
