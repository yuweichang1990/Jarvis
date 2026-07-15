// F4 元件戶口名簿：entityKey 推導與視覺簽名的純函式測試（TDD 先紅後綠）。
// 研究 09-1 戶口名簿／09-2 跨圖視覺身分；決策 docs/decisions/2026-07-15-entity-registry.md。
// 全部是純函式：同輸入永遠同輸出、跨執行穩定（不碰 Date／Math.random）。
import { describe, it, expect } from "vitest";
import {
  CATEGORY_PALETTE,
  SHAPE_BY_ROLE,
  colorOf,
  entityKeyOf,
  signatureOf,
  stableHash,
  tryEntityKeyOf,
} from "../../src/scene-bridge/entitySignature";
import { SceneApplyError } from "../../src/scene-bridge/errors";

describe("entityKeyOf — 從 semanticKey 抽出與圖別無關的身分鍵", () => {
  it("取第一個斜線後的節點名（去掉 catalogId 前綴）", () => {
    expect(entityKeyOf("bridge/使用者")).toBe("使用者");
    expect(entityKeyOf("journey/使用者")).toBe("使用者");
  });

  it("跨圖同節點名 → 同 entityKey（這是跨圖同裝的地基）", () => {
    expect(entityKeyOf("bridge/媒合服務")).toBe(entityKeyOf("high-level-arch/媒合服務"));
  });

  it("正規化：去頭尾空白（含全形空白經 NFKC 收斂後）", () => {
    expect(entityKeyOf("bridge/  使用者 ")).toBe("使用者");
    expect(entityKeyOf("bridge/　使用者　")).toBe("使用者");
  });

  it("正規化：全半形統一（NFKC）——全形英數收斂成半形", () => {
    expect(entityKeyOf("bridge/ＡＰＩ")).toBe(entityKeyOf("arch/API"));
  });

  it("正規化：大小寫統一（ASCII 一律小寫，跨圖 API/api 視為同一身分）", () => {
    expect(entityKeyOf("bridge/API")).toBe("api");
    expect(entityKeyOf("arch/Api")).toBe(entityKeyOf("bridge/api"));
  });

  it("節點名本身含斜線時，只切第一個斜線（其餘照留）", () => {
    expect(entityKeyOf("bridge/a/b")).toBe("a/b");
  });

  it("fail-closed：缺 catalogId 前綴（無斜線）→ 丟 SceneApplyError", () => {
    expect(() => entityKeyOf("沒有斜線")).toThrow(SceneApplyError);
  });

  it("fail-closed：斜線在最前（空 catalogId）→ 丟 SceneApplyError", () => {
    expect(() => entityKeyOf("/使用者")).toThrow(SceneApplyError);
  });

  it("fail-closed：節點名正規化後為空 → 丟 SceneApplyError", () => {
    expect(() => entityKeyOf("bridge/　　")).toThrow(SceneApplyError);
  });
});

describe("tryEntityKeyOf — 寬鬆版：推不出回 undefined、絕不丟錯（誕生上妝用）", () => {
  it("推得出時與 entityKeyOf 結果一致", () => {
    expect(tryEntityKeyOf("bridge/使用者")).toBe(entityKeyOf("bridge/使用者"));
    expect(tryEntityKeyOf("bridge/ＡＰＩ")).toBe("api");
  });

  it("推不出（無斜線／空 catalogId／節點名為空）一律回 undefined、不丟錯", () => {
    expect(tryEntityKeyOf("沒有斜線")).toBeUndefined();
    expect(tryEntityKeyOf("/使用者")).toBeUndefined();
    expect(tryEntityKeyOf("bridge/")).toBeUndefined();
    expect(tryEntityKeyOf("bridge/　　")).toBeUndefined();
  });
});

describe("stableHash — 決定性字串雜湊（跨執行穩定，不用 Date/Math.random）", () => {
  it("同輸入永遠同輸出", () => {
    expect(stableHash("使用者")).toBe(stableHash("使用者"));
  });

  it("回傳非負 32 位整數", () => {
    const h = stableHash("媒合服務");
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
  });

  it("跨執行穩定：釘住幾個已知輸入的雜湊值（回歸守門）", () => {
    // 這些值是 FNV-1a 32 位對 UTF-16 code unit 的決定性結果，任何改動雜湊實作都會紅。
    expect(stableHash("")).toBe(2166136261);
    expect(stableHash("a")).toBe(3826002220);
    expect(stableHash("api")).toBe(946514567);
  });
});

describe("colorOf / CATEGORY_PALETTE — 顏色來自現成分類色盤", () => {
  it("色盤都是六位十六進位色票（來自 tokens.css primitives，非自創）", () => {
    expect(CATEGORY_PALETTE.length).toBeGreaterThan(0);
    for (const c of CATEGORY_PALETTE) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("colorOf 一律回色盤內的顏色", () => {
    expect(CATEGORY_PALETTE).toContain(colorOf("使用者"));
    expect(CATEGORY_PALETTE).toContain(colorOf("媒合服務"));
  });

  it("同 entityKey → 同色（決定性）", () => {
    expect(colorOf("使用者")).toBe(colorOf("使用者"));
  });

  it("色 = 色盤[stableHash % 長度]（決定性映射）", () => {
    expect(colorOf("媒合服務")).toBe(CATEGORY_PALETTE[stableHash("媒合服務") % CATEGORY_PALETTE.length]);
  });
});

describe("signatureOf — 視覺簽名（色由 entityKey、形由 role）", () => {
  it("shape 依 role：資料=圓柱、外部系統=虛線框、服務=圓角矩形", () => {
    expect(SHAPE_BY_ROLE.data).toBe("cylinder");
    expect(SHAPE_BY_ROLE.external).toBe("dashed-rect");
    expect(SHAPE_BY_ROLE.service).toBe("rounded-rect");
    expect(signatureOf("資料庫", "data").shape).toBe("cylinder");
    expect(signatureOf("金流商", "external").shape).toBe("dashed-rect");
    expect(signatureOf("媒合服務", "service").shape).toBe("rounded-rect");
  });

  it("無 role → 形狀退回預設圓角矩形（名簿記錄仍帶 shape）", () => {
    expect(signatureOf("使用者").shape).toBe("rounded-rect");
  });

  it("色只由 entityKey 決定，與 role 無關（同鍵不同角色 → 同色不同形）", () => {
    const a = signatureOf("節點X", "data");
    const b = signatureOf("節點X", "external");
    expect(a.color).toBe(b.color);
    expect(a.shape).not.toBe(b.shape);
  });

  it("同輸入永遠同輸出（決定性）", () => {
    expect(signatureOf("使用者", "service")).toEqual(signatureOf("使用者", "service"));
  });

  it("跨圖同 entityKey 必得同簽名（09-2 跨圖視覺身分）", () => {
    const fromBridge = signatureOf(entityKeyOf("bridge/媒合服務"), "service");
    const fromArch = signatureOf(entityKeyOf("high-level-arch/媒合服務"), "service");
    expect(fromBridge).toEqual(fromArch);
  });
});
