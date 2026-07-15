// F2 facade 整合：applySkeleton 以「上畫幀序列」驅動呈現者——update 軌先淡出再移除、
// 新元素半透明進場再落定；被人中斷時，回報引擎與續畫紀錄的進度一律映射回「語意單位」
//（引擎那句「畫到第 X／Y 段」與續畫的 drawnUnits 都以單位計，幀只是視覺拍子）。
// 另驗 sceneToViewport（幽靈游標的畫面座標出口）：未綁定或視窗狀態不可用回 null。
import "./domStub";
import { describe, it, expect, beforeEach } from "vitest";
import { rect, boundText, canonicalId, canonicalAiRect } from "./fixtures";
import { fakeConvert } from "./fakeConvert";
import {
  applySkeleton,
  bindSceneBridgeForTest,
  hasPendingResume,
  sceneToViewport,
  unbindSceneBridge,
} from "../../src/scene-bridge/index";
import { FADE_IN_OPACITY, FADE_OUT_OPACITY_STEPS } from "../../src/scene-bridge/revealScript";
import type { ExcalidrawApiLike, ExcalidrawElementLike, SkeletonElement } from "../../src/scene-bridge/types";

const K_KEPT = "bridge/拍發票自動記帳";
const K_GONE = "bridge/待移除節點";

function fakeApi(initial: ExcalidrawElementLike[]) {
  let elements = initial;
  const updates: ExcalidrawElementLike[][] = [];
  const api: ExcalidrawApiLike = {
    getSceneElements: () => elements,
    updateScene: (scene) => {
      elements = [...scene.elements];
      updates.push(elements);
    },
    getAppState: () => ({}),
    getFiles: () => ({}),
  };
  return { api, updates, current: () => elements };
}

function bind(api: ExcalidrawApiLike): void {
  bindSceneBridgeForTest(api, {
    convert: fakeConvert,
    exportToSvg: async () => ({ outerHTML: "<svg/>" }) as unknown as SVGSVGElement,
    exportToBlob: async () => new Blob([""], { type: "image/png" }),
    parseMermaid: async () => ({ elements: [] }),
  });
}

function updateSceneFixture() {
  const human = rect("h1", { x: 700, y: 10 });
  const kept = canonicalAiRect(K_KEPT, { x: 30, y: 40 });
  const keptText = boundText(`${kept.id}__t`, kept.id, "舊字");
  const gone = canonicalAiRect(K_GONE, { x: 30, y: 300 });
  return { human, kept, keptText, gone, all: [human, kept, keptText, gone] };
}

const updateDraft: SkeletonElement[] = [
  { semanticKey: K_KEPT, type: "rectangle", label: "新字" },
  { semanticKey: "bridge/新節點", type: "rectangle", label: "新節點" },
];

describe("applySkeleton — update 軌的語意差異動畫（F2c，facade 整合）", () => {
  beforeEach(() => unbindSceneBridge());

  it("幀序：淡出（被移除元素透明度階梯）→ 底座（移除落定）→ 進場（半透明）→ 落定；人畫元素全程同參照", async () => {
    const s = updateSceneFixture();
    const { api, updates, current } = fakeApi(s.all);
    bind(api);

    const outcome = await applySkeleton(updateDraft, "update", async (job) => {
      job.batches.forEach((batch, index) => job.paintBatch(batch, index));
      return { status: "completed" };
    });
    expect(outcome).toEqual({ status: "completed" });

    // 淡出幀：gone 還在場上、透明度階梯下降
    FADE_OUT_OPACITY_STEPS.forEach((opacity, i) => {
      expect(updates[i].find((el) => el.id === s.gone.id)?.opacity).toBe(opacity);
      expect(updates[i]).toContain(s.human);
    });
    // 底座幀：gone 移除、同鍵改字
    const baseFrame = updates[FADE_OUT_OPACITY_STEPS.length];
    expect(baseFrame.find((el) => el.id === s.gone.id)).toBeUndefined();
    expect(baseFrame.find((el) => el.containerId === s.kept.id)?.text).toBe("新字");
    // 進場幀：新節點半透明；落定幀：透明度回原樣
    const newId = canonicalId("bridge/新節點");
    const enterFrame = updates[FADE_OUT_OPACITY_STEPS.length + 1];
    expect(enterFrame.find((el) => el.id === newId)?.opacity).toBe(FADE_IN_OPACITY);
    const finalFrame = updates.at(-1)!;
    expect(finalFrame.find((el) => el.id === newId)?.opacity).not.toBe(FADE_IN_OPACITY);
    // 人畫元素零觸碰：每一幀都是同一個物件參照
    for (const frame of updates) expect(frame).toContain(s.human);
    expect(current()).toContain(s.human);
  });

  it("淡出幀期間被中斷：回報單位進度 0／單位總數（幀數不外漏），且不記續畫入口", async () => {
    const s = updateSceneFixture();
    const { api } = fakeApi(s.all);
    bind(api);

    const outcome = await applySkeleton(updateDraft, "update", async (job) => {
      job.paintBatch(job.batches[0], 0); // 只畫了第一個淡出幀就被人打斷
      return { status: "interrupted", drawnBatches: 1, totalBatches: job.batches.length };
    });
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 0, totalBatches: 1 });
    expect(hasPendingResume()).toBe(false); // 0 個單位落定＝這張圖還沒上場，不記續畫
  });

  it("單位落定後被中斷：單位進度如實回報、續畫入口記下", async () => {
    const s = updateSceneFixture();
    const { api } = fakeApi(s.all);
    bind(api);
    const twoNew: SkeletonElement[] = [
      ...updateDraft,
      { semanticKey: "bridge/另一顆", type: "rectangle", label: "另一顆" },
    ];

    const outcome = await applySkeleton(twoNew, "update", async (job) => {
      // 淡出×2＋底座＋第一單位進場＋落定 → 畫到第 5 幀＝1 個單位落定
      const frames = FADE_OUT_OPACITY_STEPS.length + 1 + 2;
      for (let i = 0; i < frames; i += 1) job.paintBatch(job.batches[i], i);
      return { status: "interrupted", drawnBatches: frames, totalBatches: job.batches.length };
    });
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 1, totalBatches: 2 });
    expect(hasPendingResume()).toBe(true);
  });

  it("draft 軌行為不變：呈現者拍子＝語意單位（幀數＝單位數），進度映射恆等", async () => {
    const { api, updates } = fakeApi([]);
    bind(api);
    const draft: SkeletonElement[] = [
      { semanticKey: "bridge/甲", type: "rectangle", label: "甲" },
      { semanticKey: "bridge/乙", type: "rectangle", label: "乙" },
    ];
    const outcome = await applySkeleton(draft, "draft", async (job) => {
      expect(job.batches.length).toBe(2);
      job.paintBatch(job.batches[0], 0);
      return { status: "interrupted", drawnBatches: 1, totalBatches: 2 };
    });
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 1, totalBatches: 2 });
    expect(updates.length).toBe(2); // 底座＋第一單位
  });
});

describe("sceneToViewport — 幽靈游標的畫面座標出口（F2b）", () => {
  beforeEach(() => unbindSceneBridge());

  it("未綁定畫布：回 null（游標不顯示，裝飾層不丟錯）", () => {
    expect(sceneToViewport({ x: 1, y: 2 })).toBeNull();
  });

  it("已綁定且視窗狀態齊全：照 (場景 + scroll) × zoom 換算", () => {
    const { api } = fakeApi([]);
    api.getAppState = () => ({ scrollX: 100, scrollY: 50, zoom: { value: 0.5 } });
    bind(api);
    expect(sceneToViewport({ x: 20, y: 30 })).toEqual({ x: 60, y: 40 });
  });

  it("視窗狀態缺欄：回 null", () => {
    const { api } = fakeApi([]);
    bind(api); // getAppState 回 {}
    expect(sceneToViewport({ x: 1, y: 2 })).toBeNull();
  });
});
