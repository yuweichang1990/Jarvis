// 進度膠囊拍板句（決策 2026-07-12 streaming-optimistic-display）：
//   a. 四句拍板文案逐字對照（sanitize 與 perceive 共用第一句）；
//   b. 不變式防火牆：句子不含數字、不含分數字眼、不含「架構／意圖／模式／階段」內部名詞
//      （膠囊只顯示步驟，永不顯示分數，也不宣告模式切換——不變式 11）。
import { describe, expect, it } from "vitest";
import { stepLabel } from "../../src/ui/stepCapsule";
import type { TurnStep } from "../../src/ui/chatPanelTypes";

const ALL_STEPS: TurnStep[] = ["sanitize", "perceive", "gate", "draw", "save"];

describe("stepLabel：拍板文案逐字對照", () => {
  it("sanitize 與 perceive → 「正在讀你剛說的」", () => {
    expect(stepLabel("sanitize")).toBe("正在讀你剛說的");
    expect(stepLabel("perceive")).toBe("正在讀你剛說的");
  });

  it("gate → 「在想這需要哪張圖」", () => {
    expect(stepLabel("gate")).toBe("在想這需要哪張圖");
  });

  it("draw → 「動筆中」", () => {
    expect(stepLabel("draw")).toBe("動筆中");
  });

  it("save → 「記進卷宗」", () => {
    expect(stepLabel("save")).toBe("記進卷宗");
  });
});

describe("不變式防火牆：只顯示步驟，永不顯示分數與內部名詞", () => {
  it.each(ALL_STEPS)("%s 的句子不含數字（半形與全形）", (step) => {
    expect(stepLabel(step)).not.toMatch(/[0-9０-９]/);
  });

  it.each(ALL_STEPS)("%s 的句子不含「分數」「成熟度」字眼", (step) => {
    expect(stepLabel(step)).not.toMatch(/分數|成熟度|％|%/);
  });

  it.each(ALL_STEPS)("%s 的句子不含「架構／意圖／模式／階段」內部名詞", (step) => {
    expect(stepLabel(step)).not.toMatch(/架構|意圖|模式|階段/);
  });
});
