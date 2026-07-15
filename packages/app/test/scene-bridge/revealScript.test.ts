// F2c 語意差異動畫：跨輪 update 軌只有「變動的元素」動起來（研究構想 05-1）。
// buildRevealScript 把分批計畫展開成「上畫幀序列」（每幀＝一次 updateScene 的完整場景）：
//   update 軌＝淡出幀（被移除元素透明度階梯下降）→ 底座幀（移除落定＋就地改字）→
//              每個新單位「進場幀（半透明）＋落定幀（原樣）」；
//   draft／replace 軌＝一幀一單位（首繪的儀式感來自節奏與峰值排序，不加淡入）。
// 動畫標記（fadeInIds／fadeOutIds）只含 delta 元素；人畫元素與未變動元素零觸碰
// （同一參照、不出現在任何標記）。鐵律不變：最後一幀恆等於一次到位的結果。
import { describe, it, expect } from "vitest";
import { rect, boundText, canonicalId, canonicalAiRect, deepFreeze } from "./fixtures";
import { fakeConvert } from "./fakeConvert";
import { cumulativeScene, planBatches } from "../../src/scene-bridge/planBatches";
import {
  FADE_IN_OPACITY,
  FADE_OUT_OPACITY_STEPS,
  buildRevealScript,
  cursorGestureOfUnit,
  unitsCompletedAt,
} from "../../src/scene-bridge/revealScript";
import type { ExcalidrawElementLike, SkeletonElement } from "../../src/scene-bridge/types";

const K_KEPT = "bridge/拍發票自動記帳";
const K_GONE = "bridge/待移除節點";

/** 標準更新場景：人畫一顆、保留鍵一顆（帶字）、待移除鍵一顆（帶字）。 */
function updateScene() {
  const human = rect("h1", { x: 700, y: 10 });
  const kept = canonicalAiRect(K_KEPT, { x: 30, y: 40 });
  const keptText = boundText(`${kept.id}__t`, kept.id, "舊字");
  const gone = canonicalAiRect(K_GONE, { x: 30, y: 300 });
  const goneText = boundText(`${gone.id}__t`, gone.id, "要走的");
  return { human, kept, keptText, gone, goneText, all: [human, kept, keptText, gone, goneText] };
}

const updateDraft: SkeletonElement[] = [
  { semanticKey: K_KEPT, type: "rectangle", label: "新字" }, // 同鍵就地改字（不算 delta 動畫對象）
  { semanticKey: "bridge/新節點", type: "rectangle", label: "新節點" }, // 新鍵 → 淡入
  // K_GONE 消失 → 淡出後移除
];

describe("buildRevealScript — update 軌（F2c）", () => {
  it("動畫標記只含 delta：淡出＝被移除的 AI 元素（含綁定文字），淡入＝新登場元素；人畫與未變動元素不在任何標記", () => {
    const s = updateScene();
    const plan = planBatches(s.all, updateDraft, "update", fakeConvert);
    const script = buildRevealScript(s.all, plan, "update");

    expect([...script.fadeOutIds].sort()).toEqual([s.gone.id, s.goneText.id].sort());
    expect(script.fadeInIds).toEqual(plan.added.map((el) => el.id));
    const marked = new Set([...script.fadeOutIds, ...script.fadeInIds]);
    expect(marked.has(s.human.id)).toBe(false);
    expect(marked.has(s.kept.id)).toBe(false);
    expect(marked.has(s.keptText.id)).toBe(false);
  });

  it("淡出幀：被移除元素透明度按階梯下降，其他元素同一參照（零觸碰）；接著底座幀落定移除與改字", () => {
    const s = updateScene();
    const plan = planBatches(s.all, updateDraft, "update", fakeConvert);
    const script = buildRevealScript(s.all, plan, "update");

    expect(script.opening).toBeNull(); // 有淡出時不能先上底座（先上會讓被移除元素瞬間消失）
    const fadeFrames = script.steps.slice(0, FADE_OUT_OPACITY_STEPS.length);
    fadeFrames.forEach((step, i) => {
      expect(step.unitsCompleted).toBe(0);
      const goneInFrame = step.elements.find((el) => el.id === s.gone.id);
      expect(goneInFrame?.opacity).toBe(FADE_OUT_OPACITY_STEPS[i]);
      const goneTextInFrame = step.elements.find((el) => el.id === s.goneText.id);
      expect(goneTextInFrame?.opacity).toBe(FADE_OUT_OPACITY_STEPS[i]);
      // 人畫與未變動元素零觸碰：同一參照
      expect(step.elements).toContain(s.human);
      expect(step.elements).toContain(s.kept);
    });
    // 底座幀：移除落定、同鍵改字生效
    const baseStep = script.steps[FADE_OUT_OPACITY_STEPS.length];
    expect(baseStep.unitsCompleted).toBe(0);
    expect(baseStep.elements).toEqual(plan.base);
    expect(baseStep.elements.find((el) => el.id === s.gone.id)).toBeUndefined();
  });

  it("淡入：新單位先以半透明進場（帶游標手勢）、下一幀原樣落定；最後一幀恆等於一次到位（鐵律）", () => {
    const s = updateScene();
    const plan = planBatches(s.all, updateDraft, "update", fakeConvert);
    const script = buildRevealScript(s.all, plan, "update");

    const unitSteps = script.steps.slice(FADE_OUT_OPACITY_STEPS.length + 1);
    expect(unitSteps.length).toBe(plan.batches.length * 2);
    const entering = unitSteps[0];
    const landing = unitSteps[1];
    const newId = canonicalId("bridge/新節點");
    expect(entering.elements.find((el) => el.id === newId)?.opacity).toBe(FADE_IN_OPACITY);
    expect(entering.cursor).toBeDefined();
    expect(entering.unitsCompleted).toBe(0);
    expect(landing.unitsCompleted).toBe(1);
    // 落定幀與最後一幀＝一次到位結果（原參照、原透明度）
    expect(script.steps.at(-1)!.elements).toEqual([...plan.base, ...plan.added]);
    expect(script.steps.at(-1)!.elements).toEqual(cumulativeScene(plan, plan.batches.length));
  });

  it("沒有移除時：底座直接當開場（opening），幀序列只有進場＋落定", () => {
    const s = updateScene();
    const noRemoval: SkeletonElement[] = [
      { semanticKey: K_KEPT, type: "rectangle", label: "新字" },
      { semanticKey: K_GONE, type: "rectangle", label: "要走的" }, // 這次不移除
      { semanticKey: "bridge/新節點", type: "rectangle", label: "新節點" },
    ];
    const plan = planBatches(s.all, noRemoval, "update", fakeConvert);
    const script = buildRevealScript(s.all, plan, "update");
    expect(script.fadeOutIds).toEqual([]);
    expect(script.opening).toEqual(plan.base);
    expect(script.steps.length).toBe(plan.batches.length * 2);
  });

  it("只有移除、沒有新增：幀序列＝淡出幀＋底座幀，淡入標記為空", () => {
    const s = updateScene();
    const removeOnly: SkeletonElement[] = [{ semanticKey: K_KEPT, type: "rectangle", label: "新字" }];
    const plan = planBatches(s.all, removeOnly, "update", fakeConvert);
    const script = buildRevealScript(s.all, plan, "update");
    expect(script.fadeInIds).toEqual([]);
    expect(script.fadeOutIds.length).toBeGreaterThan(0);
    expect(script.steps.length).toBe(FADE_OUT_OPACITY_STEPS.length + 1);
    expect(script.steps.at(-1)!.elements).toEqual(plan.base);
  });

  it("純函式：深凍結輸入不被就地修改", () => {
    const s = updateScene();
    const plan = planBatches(s.all, updateDraft, "update", fakeConvert);
    deepFreeze(s.all);
    deepFreeze(plan);
    expect(() => buildRevealScript(s.all, plan, "update")).not.toThrow();
  });
});

describe("buildRevealScript — draft／replace 軌（首繪不加淡入，一幀一單位）", () => {
  const draft: SkeletonElement[] = [
    { semanticKey: "bridge/甲", type: "rectangle", label: "甲" },
    { semanticKey: "bridge/乙", type: "rectangle", label: "乙" },
    {
      semanticKey: "bridge/edge:甲->乙",
      type: "arrow",
      start: { semanticKey: "bridge/甲" },
      end: { semanticKey: "bridge/乙" },
    },
  ];

  it("opening＝底座；每幀＝一個單位落定（帶游標手勢與單位進度）；動畫標記為空", () => {
    const human = rect("h1");
    const plan = planBatches([human], draft, "draft", fakeConvert);
    const script = buildRevealScript([human], plan, "draft");

    expect(script.opening).toEqual(plan.base);
    expect(script.fadeInIds).toEqual([]);
    expect(script.fadeOutIds).toEqual([]);
    expect(script.steps.length).toBe(plan.batches.length);
    script.steps.forEach((step, k) => {
      expect(step.unitsCompleted).toBe(k + 1);
      expect(step.cursor).toBeDefined();
      expect(step.elements).toEqual(cumulativeScene(plan, k + 1));
    });
  });

  it("箭頭單位的游標手勢是線段：從起點元素中心滑到終點元素中心", () => {
    const plan = planBatches([], draft, "draft", fakeConvert);
    const script = buildRevealScript([], plan, "draft");
    const arrowStep = script.steps.find((step) => step.cursor?.kind === "segment");
    expect(arrowStep).toBeDefined();
    const 甲 = plan.added.find((el) => el.id === canonicalId("bridge/甲"))!;
    const 乙 = plan.added.find((el) => el.id === canonicalId("bridge/乙"))!;
    expect(arrowStep!.cursor!.from).toEqual({ x: 甲.x + 甲.width / 2, y: 甲.y + 甲.height / 2 });
    expect(arrowStep!.cursor!.to).toEqual({ x: 乙.x + 乙.width / 2, y: 乙.y + 乙.height / 2 });
  });
});

describe("unitsCompletedAt — 幀進度映射回語意單位（引擎話術與續畫都以單位計）", () => {
  it("0 幀→0；淡出／底座幀→0；進場幀→前一單位數；落定幀→單位數進位；超過幀數→全部單位", () => {
    const s = updateScene();
    const plan = planBatches(s.all, updateDraft, "update", fakeConvert);
    const script = buildRevealScript(s.all, plan, "update");
    const fadeCount = FADE_OUT_OPACITY_STEPS.length;

    expect(unitsCompletedAt(script, 0)).toBe(0);
    expect(unitsCompletedAt(script, fadeCount)).toBe(0); // 只畫完淡出幀
    expect(unitsCompletedAt(script, fadeCount + 1)).toBe(0); // 底座幀
    expect(unitsCompletedAt(script, fadeCount + 2)).toBe(0); // 進場幀（單位還沒落定）
    expect(unitsCompletedAt(script, fadeCount + 3)).toBe(1); // 落定幀
    expect(unitsCompletedAt(script, 999)).toBe(plan.batches.length);
  });
});

describe("cursorGestureOfUnit — 單位的游標手勢（場景座標）", () => {
  it("節點單位＝指向根元素中心的點", () => {
    const node = rect("n1", { x: 10, y: 20, width: 100, height: 60 });
    const g = cursorGestureOfUnit([node], new Map([[node.id, node]]));
    expect(g).toEqual({ kind: "point", from: { x: 60, y: 50 }, to: { x: 60, y: 50 } });
  });

  it("箭頭單位＝從起點元素中心到終點元素中心的線段；綁定缺席時退回箭頭自身端點", () => {
    const a = rect("a", { x: 0, y: 0, width: 100, height: 100 });
    const arrowEl: ExcalidrawElementLike = {
      id: "e",
      type: "arrow",
      x: 5,
      y: 6,
      width: 200,
      height: 40,
      startBinding: { elementId: "a" },
      endBinding: { elementId: "不在場上" },
    };
    const g = cursorGestureOfUnit([arrowEl], new Map([[a.id, a]]));
    expect(g.kind).toBe("segment");
    expect(g.from).toEqual({ x: 50, y: 50 }); // a 的中心
    expect(g.to).toEqual({ x: 205, y: 46 }); // 綁定解不開 → 箭頭自身的另一端
  });
});
