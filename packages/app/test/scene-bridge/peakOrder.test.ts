// F2a 峰值儀式：首繪批次排序讓「主軸線」壓軸登場（研究構想 06-3）。
// 主軸辨識規則（決定性）：把每個「箭頭單位」視為一條有向邊（起點＝startBinding、
// 終點＝endBinding），找出「首尾相接能連成的最長箭頭鏈」（上一條的終點＝下一條的
// 起點）；同長時取「第一條邊在原順序中最早」的那條鏈。鏈長 ≥ 2 才算主軸——
// 只有一條箭頭談不上「貫穿全圖的主幹」，維持原順序。
// 排序結果：非主鏈單位保持原相對順序在前，主鏈箭頭按鏈的行進方向排最後。
import { describe, it, expect } from "vitest";
import { rect, arrow, deepFreeze } from "./fixtures";
import { orderBatchesForPeak } from "../../src/scene-bridge/peakOrder";
import type { ExcalidrawElementLike } from "../../src/scene-bridge/types";

/** 一個語意單位（批）：根元素在前。節點單位＝一個框；箭頭單位＝一條箭頭。 */
function unitOf(...els: ExcalidrawElementLike[]): ExcalidrawElementLike[] {
  return els;
}

const G = rect("G");
const I = rect("I");
const S = rect("S");
const C = rect("C");
const X = rect("X");

describe("orderBatchesForPeak — 主軸線壓軸（F2a）", () => {
  it("G→I→S→C 主鏈壓軸：亂序輸入下，主鏈箭頭按行進方向排到最後，旁支箭頭保持原相對順序", () => {
    const a1 = arrow("a1", "G", "I");
    const a2 = arrow("a2", "I", "S");
    const a3 = arrow("a3", "S", "C");
    const side = arrow("side", "I", "X");
    const batches = [
      unitOf(G),
      unitOf(I),
      unitOf(S),
      unitOf(C),
      unitOf(X),
      // 箭頭故意亂序：a2、旁支、a1、a3
      unitOf(a2),
      unitOf(side),
      unitOf(a1),
      unitOf(a3),
    ];
    const ordered = orderBatchesForPeak(batches);
    const roots = ordered.map((unit) => unit[0].id);
    // 節點在前、旁支箭頭次之（原相對順序）、主鏈 a1→a2→a3 壓軸
    expect(roots).toEqual(["G", "I", "S", "C", "X", "side", "a1", "a2", "a3"]);
  });

  it("單位參照不變（回傳新外層陣列、不就地修改輸入、批內元素同參照）", () => {
    const a1 = arrow("a1", "G", "I");
    const a2 = arrow("a2", "I", "S");
    const batches = deepFreeze([unitOf(G), unitOf(I), unitOf(S), unitOf(a2), unitOf(a1)]);
    const ordered = orderBatchesForPeak(batches);
    expect(ordered).not.toBe(batches);
    // 每個單位仍是原本那個陣列（元素零複製，z-order 與參照語意不受影響）
    for (const unit of ordered) expect(batches).toContain(unit);
    expect(ordered.map((unit) => unit[0].id)).toEqual(["G", "I", "S", "a1", "a2"]);
  });

  it("決定性：同輸入重跑結果相同；兩條同長鏈取「第一條邊原順序最早」的那條", () => {
    const e1 = arrow("e1", "G", "I");
    const e2 = arrow("e2", "I", "S");
    const e3 = arrow("e3", "C", "X");
    const e4 = arrow("e4", "X", "G2");
    const G2 = rect("G2");
    // 輸入順序：e3 比 e1 早出現 → e3→e4 這條鏈勝出壓軸；e1、e2 保持原相對順序在前
    const batches = [
      unitOf(G), unitOf(I), unitOf(S), unitOf(C), unitOf(X), unitOf(G2),
      unitOf(e3), unitOf(e1), unitOf(e4), unitOf(e2),
    ];
    const first = orderBatchesForPeak(batches).map((unit) => unit[0].id);
    const second = orderBatchesForPeak(batches).map((unit) => unit[0].id);
    expect(first).toEqual(second);
    expect(first).toEqual(["G", "I", "S", "C", "X", "G2", "e1", "e2", "e3", "e4"]);
  });

  it("鏈長不足 2（單一箭頭或箭頭互不相接）：談不上主軸，順序原樣不動", () => {
    const lone = arrow("lone", "G", "I");
    const apart = arrow("apart", "S", "C");
    // lone 的終點 I 不是 apart 的起點 S → 接不起來，各自成鏈長 1
    const batches = [unitOf(G), unitOf(I), unitOf(S), unitOf(C), unitOf(lone), unitOf(apart)];
    expect(orderBatchesForPeak(batches).map((u) => u[0].id)).toEqual([
      "G", "I", "S", "C", "lone", "apart",
    ]);
  });

  it("缺綁定端點的箭頭不參與主鏈（畫布上的浮動箭頭串不進主幹）", () => {
    const unbound = arrow("unbound", null, null);
    const a1 = arrow("a1", "G", "I");
    const a2 = arrow("a2", "I", "S");
    const batches = [unitOf(G), unitOf(I), unitOf(S), unitOf(unbound), unitOf(a1), unitOf(a2)];
    expect(orderBatchesForPeak(batches).map((u) => u[0].id)).toEqual([
      "G", "I", "S", "unbound", "a1", "a2",
    ]);
  });

  it("有環也不無窮迴圈：G→I→G 的環取其中一條合法鏈壓軸", () => {
    const a1 = arrow("a1", "G", "I");
    const a2 = arrow("a2", "I", "G");
    const batches = [unitOf(G), unitOf(I), unitOf(a1), unitOf(a2)];
    const roots = orderBatchesForPeak(batches).map((u) => u[0].id);
    // 一條路徑內每條邊只用一次：a1→a2 是最長鏈（先找到者勝）
    expect(roots).toEqual(["G", "I", "a1", "a2"]);
  });

  it("空批次與純節點批次：原樣回傳", () => {
    expect(orderBatchesForPeak([])).toEqual([]);
    const batches = [unitOf(G), unitOf(I)];
    expect(orderBatchesForPeak(batches).map((u) => u[0].id)).toEqual(["G", "I"]);
  });
});
