// 偏好清洗（邊界輸入驗證）的單元測試：localStorage 是外部資料，逐欄白名單驗證，
// 非法欄位丟棄退預設（審查追補，2026-07-13；決定性純函式）。
import { describe, it, expect } from "vitest";
import { sanitizePreferences, DEFAULT_PREFERENCES } from "../../src/ui/settingsTypes";

describe("sanitizePreferences", () => {
  it("合法完整偏好原樣通過（每欄都收）", () => {
    const raw = {
      voicePushToTalk: false,
      voiceAutoSend: true,
      recognitionLang: "en-US",
      penOnly: false,
      handedness: "left",
      appearance: "dark",
      statusExternalization: "ambient",
    };
    expect(sanitizePreferences(raw)).toEqual(raw);
  });

  it("statusExternalization 三檔白名單：合法值收、非法值丟（F1 狀態外化光譜）", () => {
    expect(sanitizePreferences({ statusExternalization: "hidden" })).toEqual({
      statusExternalization: "hidden",
    });
    expect(sanitizePreferences({ statusExternalization: "meter" })).toEqual({
      statusExternalization: "meter",
    });
    expect(sanitizePreferences({ statusExternalization: "loud" })).toEqual({});
    expect(sanitizePreferences({ statusExternalization: 1 })).toEqual({});
  });

  it("非物件輸入（null、陣列、字串、數字）一律回空物件", () => {
    expect(sanitizePreferences(null)).toEqual({});
    expect(sanitizePreferences([1, 2])).toEqual({});
    expect(sanitizePreferences("dark")).toEqual({});
    expect(sanitizePreferences(42)).toEqual({});
    expect(sanitizePreferences(undefined)).toEqual({});
  });

  it("非法枚舉值與錯型別逐欄丟棄，合法欄位保留", () => {
    const raw = {
      voicePushToTalk: "yes", // 錯型別 → 丟
      voiceAutoSend: false, // 合法 → 收
      recognitionLang: "", // 空字串 → 丟
      penOnly: 1, // 錯型別 → 丟
      handedness: "ambidextrous", // 非法枚舉 → 丟
      appearance: "system", // 合法 → 收
    };
    expect(sanitizePreferences(raw)).toEqual({ voiceAutoSend: false, appearance: "system" });
  });

  it("未知欄位不外洩（白名單：只收 Preferences 既有欄位）", () => {
    const raw = { appearance: "light", injected: "<script>", __proto__: { hacked: true } };
    const out = sanitizePreferences(raw);
    expect(out).toEqual({ appearance: "light" });
    expect(Object.keys(out)).toEqual(["appearance"]);
  });

  it("超長 recognitionLang 丟棄（上限 35 字元）", () => {
    expect(sanitizePreferences({ recognitionLang: "x".repeat(36) })).toEqual({});
    expect(sanitizePreferences({ recognitionLang: "zh-TW" })).toEqual({ recognitionLang: "zh-TW" });
  });

  it("決定性：同輸入永遠同輸出，且不動輸入物件", () => {
    const raw = Object.freeze({ handedness: "left", appearance: "bogus" });
    expect(sanitizePreferences(raw)).toEqual(sanitizePreferences(raw));
    expect(sanitizePreferences(raw)).toEqual({ handedness: "left" });
  });

  it("清洗結果與預設合併後永遠是合法完整偏好", () => {
    const merged = { ...DEFAULT_PREFERENCES, ...sanitizePreferences({ appearance: "dark", penOnly: "?" }) };
    expect(merged.appearance).toBe("dark");
    expect(merged.penOnly).toBe(DEFAULT_PREFERENCES.penOnly);
    expect(["left", "right"]).toContain(merged.handedness);
  });
});
