// 保底輸出的邊界防護（審查 G1-3）：中斷停手句的批次數字要先驗形才能上句子——
// 垃圾數字寧可不報數，也不報一個假數（fail-closed 的話術版）；
// 0 批中斷（一段都沒畫上）走專屬誠實句，不帶任何交付宣稱。
import { describe, expect, it } from "vitest";
import {
  drawInterruptedBeforeStartReply,
  drawInterruptedByHumanReply,
} from "../../src/engine/fallbacks";

const BASE = "先回到記帳這件事。";

describe("drawInterruptedByHumanReply 的批次數字防護（G1-3）", () => {
  it("合法數字：如實報畫到第幾段（拍板句原樣）", () => {
    const r = drawInterruptedByHumanReply(BASE, 2, 5);
    expect(r).toContain(BASE);
    expect(r).toContain(
      "你動筆了，我先停手——這張圖畫到第 2 段（共 5 段），畫上的都算數；想讓我接著畫就說一聲。",
    );
  });

  it.each<[string, number, number]>([
    ["drawn 是 NaN", Number.NaN, 5],
    ["drawn 是負數", -1, 5],
    ["drawn 大於 total", 6, 5],
    ["drawn 非整數", 1.5, 5],
    ["total 是 0", 1, 0],
    ["total 是 Infinity", 2, Number.POSITIVE_INFINITY],
    ["drawn 是 0（0 批另有專屬句，這裡是防呆）", 0, 5],
  ])("垃圾數字（%s）：省略數字、句形仍通順", (_name, drawn, total) => {
    const r = drawInterruptedByHumanReply(BASE, drawn, total);
    expect(r).toContain(BASE);
    expect(r).toContain("我先停手");
    expect(r).toContain("畫上的都算數");
    expect(r).not.toMatch(/第 .+ 段/);
    expect(r).not.toContain("NaN");
    expect(r).not.toContain("Infinity");
  });
});

describe("drawInterruptedBeforeStartReply（G1-3：0 批中斷專屬句）", () => {
  it("誠實說一段都還沒畫上，不帶交付句、不說畫上的都算數", () => {
    const r = drawInterruptedBeforeStartReply(BASE);
    expect(r).toContain(BASE);
    expect(r).toContain("一段都還沒畫上");
    expect(r).not.toContain("畫上的都算數");
    expect(r).not.toContain("畫在右邊");
  });
});
