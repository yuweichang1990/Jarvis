// F1 狀態外化光譜——白話環境句 ambientStatus 的單元測試
// （決策 2026-07-15 status-externalization-spectrum；研究代號 05-2）。
//
// 驗收要點：九句話術逐字、三檔門檻邊界、組句規則決定性、永無數字、
// phase 不影響輸出（簽名保留給日後分階段換語氣）、不動輸入物件。
import { describe, expect, it } from "vitest";
import {
  AXIS_LABELS,
  AXIS_STATUS_PHRASES,
  ambientStatus,
  axisTier,
} from "../src/ambientStatus";
import type { AxisMaturity, Phase } from "../src/router";

const ALL_PHASES: Phase[] = [
  "intent_open",
  "intent_clarify",
  "capability_split",
  "arch_design",
  "arch_drilldown",
  "ops",
];

function axes(p: number, u: number, v: number): AxisMaturity {
  return { problemAndAudience: p, userFlow: u, businessValue: v };
}

describe("axisTier 三檔門檻（<0.4 起步、0.4–<0.7 成形中、≥0.7 大致清楚）", () => {
  it("邊界值逐一對照", () => {
    expect(axisTier(0)).toBe("low");
    expect(axisTier(0.39)).toBe("low");
    expect(axisTier(0.4)).toBe("mid");
    expect(axisTier(0.69)).toBe("mid");
    expect(axisTier(0.7)).toBe("high");
    expect(axisTier(1)).toBe("high");
  });

  it("非法輸入退保底（fail-closed 往起步檔退；超界值夾回 0–1）", () => {
    expect(axisTier(Number.NaN)).toBe("low");
    expect(axisTier(Number.POSITIVE_INFINITY)).toBe("low");
    expect(axisTier(-0.5)).toBe("low");
    expect(axisTier(1.5)).toBe("high"); // 有限值超過 1：夾回 1
  });
});

describe("九句話術逐字（主 agent 定稿，逐字用）", () => {
  it("問題與對象軸三句", () => {
    expect(AXIS_STATUS_PHRASES.problemAndAudience.low).toBe("還在摸這是為誰解決什麼痛");
    expect(AXIS_STATUS_PHRASES.problemAndAudience.mid).toBe("誰會用開始有輪廓了");
    expect(AXIS_STATUS_PHRASES.problemAndAudience.high).toBe("大概摸清了誰會用、為了什麼痛");
  });

  it("使用者流程軸三句", () => {
    expect(AXIS_STATUS_PHRASES.userFlow.low).toBe("還沒聊到他們會怎麼走一遍");
    expect(AXIS_STATUS_PHRASES.userFlow.mid).toBe("怎麼走一遍聊出雛形了");
    expect(AXIS_STATUS_PHRASES.userFlow.high).toBe("使用者怎麼走一遍已經說得出來");
  });

  it("價值軸三句", () => {
    expect(AXIS_STATUS_PHRASES.businessValue.low).toBe("為什麼值得做還沒著墨");
    expect(AXIS_STATUS_PHRASES.businessValue.mid).toBe("為什麼值得做有了初步說法");
    expect(AXIS_STATUS_PHRASES.businessValue.high).toBe("為什麼值得做講得清楚了");
  });

  it("三軸的白話名稱（微儀表 hover 用）", () => {
    expect(AXIS_LABELS.problemAndAudience).toBe("問題與對象");
    expect(AXIS_LABELS.userFlow).toBe("使用者流程");
    expect(AXIS_LABELS.businessValue).toBe("價值");
  });
});

describe("ambientStatus 組句規則（決定性）", () => {
  it("三軸同檔（全起步）→ 一句概括（固定軸序取首軸）", () => {
    expect(ambientStatus(axes(0, 0, 0), "intent_open")).toBe("還在摸這是為誰解決什麼痛。");
  });

  it("三軸同檔（全成形中、分數不同）→ 一句概括（取分數最高軸）", () => {
    expect(ambientStatus(axes(0.45, 0.5, 0.6), "intent_clarify")).toBe(
      "為什麼值得做有了初步說法。",
    );
  });

  it("三軸同檔（全大致清楚）→ 一句概括", () => {
    expect(ambientStatus(axes(1, 0.9, 0.7), "arch_design")).toBe(
      "大概摸清了誰會用、為了什麼痛。",
    );
  });

  it("檔不同 → 最高軸放前、最低軸放後、中間軸省略", () => {
    expect(ambientStatus(axes(0.8, 0.2, 0.5), "intent_clarify")).toBe(
      "大概摸清了誰會用、為了什麼痛，還沒聊到他們會怎麼走一遍。",
    );
    expect(ambientStatus(axes(0.5, 0.2, 0.1), "intent_open")).toBe(
      "誰會用開始有輪廓了，為什麼值得做還沒著墨。",
    );
  });

  it("最高分同分 → 依固定軸序（問題與對象→流程→價值）取前者", () => {
    expect(ambientStatus(axes(0.8, 0.8, 0.2), "intent_clarify")).toBe(
      "大概摸清了誰會用、為了什麼痛，為什麼值得做還沒著墨。",
    );
  });

  it("最低分同分 → 依固定軸序，排最後的軸放句尾", () => {
    expect(ambientStatus(axes(0.8, 0.2, 0.2), "intent_clarify")).toBe(
      "大概摸清了誰會用、為了什麼痛，為什麼值得做還沒著墨。",
    );
  });

  it("非法軸值退保底（NaN 當 0 起步），輸出仍是合法句子", () => {
    expect(ambientStatus(axes(Number.NaN, 0.5, 0.5), "intent_open")).toBe(
      "怎麼走一遍聊出雛形了，還在摸這是為誰解決什麼痛。",
    );
  });
});

describe("ambientStatus 不變式", () => {
  it("永不顯示數字（0–1 全域掃格，含半形、全形數字與百分比）", () => {
    const grid = [0, 0.1, 0.2, 0.3, 0.39, 0.4, 0.5, 0.69, 0.7, 0.9, 1];
    for (const p of grid) {
      for (const u of grid) {
        for (const v of grid) {
          const out = ambientStatus(axes(p, u, v), "intent_open");
          expect(out).not.toMatch(/[0-9０-９%％]/);
          expect(out.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("決定性：同輸入永遠同輸出", () => {
    const input = axes(0.66, 0.12, 0.88);
    expect(ambientStatus(input, "ops")).toBe(ambientStatus(input, "ops"));
  });

  it("phase 不影響輸出（簽名保留，六個階段輸出一致）", () => {
    const input = axes(0.8, 0.2, 0.5);
    const outputs = ALL_PHASES.map((phase) => ambientStatus(input, phase));
    expect(new Set(outputs).size).toBe(1);
  });

  it("不動輸入物件（凍結輸入也能算，且值不變）", () => {
    const input = Object.freeze(axes(0.8, 0.2, 0.5));
    ambientStatus(input, "intent_open");
    expect(input).toEqual(axes(0.8, 0.2, 0.5));
  });
});
