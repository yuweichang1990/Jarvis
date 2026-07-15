// F3 熟手快車道：純函式單元測試。
// 傾倒偵測（isDumpInput）與「就畫」跳過門檻時的軸標推測（markSkippedAxes）——
// 兩者都是決定性純函式：同樣輸入永遠得到同樣輸出，門檻常數單一來源（fastLane.ts）。

import { describe, expect, it } from "vitest";
import {
  AXIS_LABELS,
  DUMP_MIN_LINES,
  DUMP_MULTILINE_MIN_CHARS,
  DUMP_SINGLE_MIN_CHARS,
  isDumpInput,
  markSkippedAxes,
  skippedAxisNote,
} from "../../src/engine/fastLane";
import type { AxisMaturity, Card } from "../../src/engine/types";

const GATE = 0.7;

describe("isDumpInput：傾倒偵測（正反例與邊界）", () => {
  it(`單段 ≥${DUMP_SINGLE_MIN_CHARS} 字判定為傾倒`, () => {
    expect(isDumpInput("想".repeat(DUMP_SINGLE_MIN_CHARS))).toBe(true);
  });

  it(`單段 ${DUMP_SINGLE_MIN_CHARS - 1} 字（差一字）不是傾倒`, () => {
    expect(isDumpInput("想".repeat(DUMP_SINGLE_MIN_CHARS - 1))).toBe(false);
  });

  it(`≥${DUMP_MIN_LINES} 個非空行且 ≥${DUMP_MULTILINE_MIN_CHARS} 字判定為傾倒`, () => {
    const dump = ["甲".repeat(80), "乙".repeat(80), "丙".repeat(80)].join("\n"); // 3 行、242 字
    expect(dump.length).toBeGreaterThanOrEqual(DUMP_MULTILINE_MIN_CHARS);
    expect(isDumpInput(dump)).toBe(true);
    const short = ["甲".repeat(60), "乙".repeat(60), "丙".repeat(60)].join("\n"); // 3 行、182 字
    expect(short.length).toBeLessThan(DUMP_MULTILINE_MIN_CHARS);
    expect(isDumpInput(short)).toBe(false); // 行數夠但字數不足
  });

  it("字數夠但非空行不足（兩行）不是傾倒", () => {
    const text = ["甲".repeat(120), "乙".repeat(120)].join("\n"); // 241 字、2 非空行
    expect(text.length).toBeLessThan(DUMP_SINGLE_MIN_CHARS);
    expect(isDumpInput(text)).toBe(false);
  });

  it("空白行不算非空行；頭尾空白不計入字數", () => {
    const twoLines = ["甲".repeat(110), "   ", "\t", "乙".repeat(110)].join("\n");
    expect(isDumpInput(twoLines)).toBe(false); // 只有 2 個非空行
    const padded = `   ${"想".repeat(DUMP_SINGLE_MIN_CHARS - 1)}   `;
    expect(isDumpInput(padded)).toBe(false); // trim 後 349 字
  });

  it("空字串與純空白不是傾倒", () => {
    expect(isDumpInput("")).toBe(false);
    expect(isDumpInput("   \n\n  ")).toBe(false);
  });
});

const LOW_AXES: AxisMaturity = { problemAndAudience: 0.4, userFlow: 0.2, businessValue: 0.2 };

describe("markSkippedAxes：「就畫」跳過的軸標成推測", () => {
  it("三軸皆未達標且無既有卡片：補三張占位卡，型別對映、標 assumption、進 unresolvedFields", () => {
    const marked = markSkippedAxes(undefined, LOW_AXES, GATE);
    expect(marked).toHaveLength(3);
    expect(marked?.map((c) => c.type)).toEqual(["intent", "flow", "value"]);
    for (const card of marked ?? []) {
      expect(card.status).toBe("assumption");
      expect(card.unresolvedFields?.length).toBeGreaterThan(0);
    }
    expect(marked?.[0].unresolvedFields).toEqual([skippedAxisNote("problemAndAudience")]);
  });

  it("恰好等於門檻（0.7）的軸不標；只有低於門檻的軸被標", () => {
    const axes: AxisMaturity = { problemAndAudience: 0.7, userFlow: 0.69, businessValue: 0.9 };
    const marked = markSkippedAxes([], axes, GATE);
    expect(marked).toHaveLength(1);
    expect(marked?.[0].type).toBe("flow");
    expect(marked?.[0].title).toContain(AXIS_LABELS.userFlow);
  });

  it("既有對應卡片：標 assumption、追加註記，原有 unresolvedFields 保留，且不就地修改輸入", () => {
    const cards: Card[] = [
      { type: "flow", title: "買完菜三秒記完", unresolvedFields: ["誰輸入金額"] },
    ];
    const snapshot = structuredClone(cards);
    const axes: AxisMaturity = { problemAndAudience: 0.8, userFlow: 0.3, businessValue: 0.9 };
    const marked = markSkippedAxes(cards, axes, GATE);
    expect(cards).toEqual(snapshot); // 不可變：輸入不動
    const flow = marked?.find((c) => c.type === "flow");
    expect(flow?.status).toBe("assumption");
    expect(flow?.unresolvedFields).toEqual(["誰輸入金額", skippedAxisNote("userFlow")]);
  });

  it("已標 validated 的卡片不降級，但仍追加註記（不覆蓋人給的判定）", () => {
    const cards: Card[] = [
      { type: "value", title: "看得到就省得下", status: "validated" },
    ];
    const axes: AxisMaturity = { problemAndAudience: 0.8, userFlow: 0.8, businessValue: 0.1 };
    const marked = markSkippedAxes(cards, axes, GATE);
    expect(marked?.[0].status).toBe("validated");
    expect(marked?.[0].unresolvedFields).toEqual([skippedAxisNote("businessValue")]);
  });

  it("同一註記不重複追加（同輪重跑仍得同結果——決定性）", () => {
    const once = markSkippedAxes([{ type: "intent", title: "痛點" }], LOW_AXES, GATE);
    const twice = markSkippedAxes(once, LOW_AXES, GATE);
    expect(twice).toEqual(once);
  });

  it("三軸皆達標：原樣返回，不生占位卡", () => {
    const axes: AxisMaturity = { problemAndAudience: 0.8, userFlow: 0.9, businessValue: 0.7 };
    const cards: Card[] = [{ type: "intent", title: "全家記帳" }];
    expect(markSkippedAxes(cards, axes, GATE)).toEqual(cards);
    expect(markSkippedAxes(undefined, axes, GATE)).toBeUndefined();
  });
});
