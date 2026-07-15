// createScenePort 的非同步契約測試（docs/decisions/2026-07-12-sceneport-async-batch-draw.md）。
// 引擎側的正典簽名：importMermaid(source, catalogId?) 只解析補鍵；applySkeleton(sk, mode)
// 回 Promise<DrawOutcome>——有呈現者時分批（intervalMs 200）、畫完或讓路才 resolve；
// 沒有呈現者（或只有一批）一次到位、立即 completed。
import "../scene-bridge/domStub";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { rect, canonicalAiRect } from "../scene-bridge/fixtures";
import { createScenePort } from "../../src/app-shell/scenePort";
import { bindSceneBridgeForTest, unbindSceneBridge } from "../../src/scene-bridge";
import type { ConvertFn, ExcalidrawApiLike, ExcalidrawElementLike } from "../../src/scene-bridge/types";
import type { DrawingJob } from "../../src/ui";
import type { DrawOutcome } from "jarvis-core/src/engine";

let realConvert: ConvertFn;
beforeAll(async () => {
  const m = await import("@excalidraw/excalidraw");
  realConvert = m.convertToExcalidrawElements as unknown as ConvertFn;
});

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

function bind(api: ExcalidrawApiLike, parseMermaid?: (mmd: string) => Promise<{ elements: readonly Record<string, unknown>[] }>) {
  bindSceneBridgeForTest(api, {
    convert: realConvert,
    exportToSvg: async () => ({ outerHTML: "<svg/>" }) as unknown as SVGSVGElement,
    exportToBlob: async () => new Blob([""], { type: "image/png" }),
    parseMermaid: parseMermaid ?? (async () => ({ elements: [] })),
  });
}

const twoNodeDraft = [
  { semanticKey: "journey/開始", type: "rectangle" as const, label: "開始" },
  { semanticKey: "journey/結束", type: "rectangle" as const, label: "結束" },
];

describe("createScenePort — applySkeleton 非同步分批", () => {
  beforeEach(() => unbindSceneBridge());

  it("有呈現者：計畫交給 present（intervalMs 200），畫完 resolve completed", async () => {
    const { api, updates } = fakeApi([]);
    bind(api);
    const present = vi.fn(async (job: DrawingJob): Promise<DrawOutcome> => {
      expect(job.intervalMs).toBe(200);
      job.batches.forEach((batch, index) => job.paintBatch(batch, index));
      return { status: "completed" };
    });
    const port = createScenePort(present);
    const outcome = await port.applySkeleton(twoNodeDraft, "draft");
    expect(outcome).toEqual({ status: "completed" });
    expect(present).toHaveBeenCalledTimes(1);
    expect(updates.length).toBe(1 + 2); // 底座＋兩批
  });

  it("中途讓路：present 回 interrupted（帶進度），場景停在合法前綴", async () => {
    const { api, current } = fakeApi([]);
    bind(api);
    const port = createScenePort(async (job) => {
      job.paintBatch(job.batches[0], 0); // 只畫到第一批人就動筆了
      return { status: "interrupted", drawnBatches: 1, totalBatches: job.batches.length };
    });
    const outcome = await port.applySkeleton(twoNodeDraft, "draft");
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 1, totalBatches: 2 });
    const texts = current().map((el) => el.text).filter(Boolean);
    expect(texts).toContain("開始");
    expect(texts).not.toContain("結束"); // 第二批沒畫，畫上的都算數、沒畫的不出現
  });

  it("呈現者 reject（某批上畫拋錯）：applySkeleton 原樣 reject，引擎走保底鏈", async () => {
    const { api } = fakeApi([]);
    bind(api);
    const boom = new Error("paint boom");
    const port = createScenePort(async () => {
      throw boom;
    });
    await expect(port.applySkeleton(twoNodeDraft, "draft")).rejects.toBe(boom);
  });

  it("沒有呈現者：一次到位、立即 completed（單一次 updateScene）", async () => {
    const { api, updates } = fakeApi([]);
    bind(api);
    const port = createScenePort();
    const outcome = await port.applySkeleton(twoNodeDraft, "draft");
    expect(outcome).toEqual({ status: "completed" });
    expect(updates.length).toBe(1);
  });

  it("只有一批：即使有呈現者也一次到位，present 不被呼叫", async () => {
    const { api, updates } = fakeApi([]);
    bind(api);
    const present = vi.fn(async (_job: DrawingJob): Promise<DrawOutcome> => ({ status: "completed" }));
    const port = createScenePort(present);
    const outcome = await port.applySkeleton(
      [{ semanticKey: "journey/單", type: "rectangle", label: "單" }],
      "draft",
    );
    expect(outcome).toEqual({ status: "completed" });
    expect(present).not.toHaveBeenCalled();
    expect(updates.length).toBe(1);
  });
});

describe("createScenePort — importMermaid 只解析補鍵、catalogId 傳到 frameTag", () => {
  beforeEach(() => unbindSceneBridge());

  const parsedOf = (name: string) => ({
    elements: [
      { id: "A", type: "rectangle", x: 0, y: 0, width: 100, height: 60, label: { text: `${name}甲` } },
      { id: "B", type: "rectangle", x: 0, y: 150, width: 100, height: 60, label: { text: `${name}乙` } },
    ] as Record<string, unknown>[],
  });

  it("importMermaid 不上畫；catalogId 成為語意鍵前綴（frameTag）", async () => {
    const { api, updates } = fakeApi([]);
    bind(api, async () => parsedOf("流"));
    const port = createScenePort();
    const tagged = (await port.importMermaid("flowchart TD; A-->B", "sequence")) as Record<string, unknown>[];
    expect(updates.length).toBe(0);
    for (const el of tagged) {
      expect(String(el.semanticKey).startsWith("sequence/")).toBe(true);
    }
  });

  it("不同 catalogId 的圖互不相蓋（修掉共用 frameTag「diagram」的舊缺陷）", async () => {
    const { api, current } = fakeApi([canonicalAiRect("flow/既有節點"), rect("h1")]);
    bind(api, async () => parsedOf("次"));
    const port = createScenePort();
    const tagged = await port.importMermaid("sequenceDiagram; ...", "sequence");
    await port.applySkeleton(tagged, "draft");
    // flow 圖的元素與人畫元素都還在，sequence 圖另立 frame
    const ids = current().map((el) => el.id);
    expect(ids).toContain("sb__flow/既有節點");
    expect(ids).toContain("h1");
    expect(ids).toContain("sb__sequence/次甲");
  });
});
