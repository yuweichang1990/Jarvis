// planBatches（分批上畫計畫）測試。權威：docs/decisions/2026-07-12-sceneport-async-batch-draw.md
// 第 3 條——切批以語意為單位、順序節點→外框→箭頭、update 軌移除與改字一次到位。
// 鐵律（決策原文「非取捨項」，性質測試把關）：base 加上全部批次的累積結果，必須與
// 一次到位（applySkeletonToElements）完全相等。性質測試用「決定性假轉換器」——真轉換器
// （convertToExcalidrawElements）每次呼叫會生成隨機 seed/versionNonce，兩次呼叫的輸出
// 天生不深等；切批正確性與轉換器內部無關，假轉換器忠實模擬其契約形狀（容器＋綁定文字
// 子元素、箭頭帶 start/endBinding、frame 成員補 frameId）。真轉換器另以單元案例鎖形狀。
import "./domStub";
import { describe, it, expect, beforeAll } from "vitest";
import { rect, boundText, arrow, aiMeta, canonicalId, canonicalAiRect, deepFreeze } from "./fixtures";
import { cumulativeScene, planBatches, type BatchPlan } from "../../src/scene-bridge/planBatches";
import { applySkeletonToElements } from "../../src/scene-bridge/applySkeleton";
import { tagImportedSkeletons } from "../../src/scene-bridge/importMermaid";
import type {
  ApplyMode,
  ConvertFn,
  ExcalidrawElementLike,
  SkeletonElement,
} from "../../src/scene-bridge/types";

let realConvert: ConvertFn;
beforeAll(async () => {
  const m = await import("@excalidraw/excalidraw");
  realConvert = m.convertToExcalidrawElements as unknown as ConvertFn;
});

// ── 決定性假轉換器（契約形狀：容器＋綁定文字、箭頭綁定、frame 成員 frameId） ──────

function labelChild(containerId: string, text: string): ExcalidrawElementLike {
  return {
    id: `${containerId}__label`,
    type: "text",
    text,
    originalText: text,
    x: 0,
    y: 0,
    width: 40,
    height: 20,
    containerId,
  };
}

const fakeConvert: ConvertFn = (skeletons) => {
  const out: ExcalidrawElementLike[] = [];
  const frameOf = new Map<string, string>();
  for (const sk of skeletons) {
    const id = String(sk.id);
    const labelText = (sk.label as { text?: string } | undefined)?.text;
    const customData = sk.customData as Record<string, unknown> | undefined;
    const geo = {
      x: Number(sk.x ?? 0),
      y: Number(sk.y ?? 0),
      width: Number(sk.width ?? 100),
      height: Number(sk.height ?? 60),
    };
    if (sk.type === "arrow") {
      const start = (sk.start as { id?: string } | undefined)?.id;
      const end = (sk.end as { id?: string } | undefined)?.id;
      out.push({
        id,
        type: "arrow",
        ...geo,
        startBinding: start !== undefined ? { elementId: start } : null,
        endBinding: end !== undefined ? { elementId: end } : null,
        boundElements: labelText !== undefined ? [{ id: `${id}__label`, type: "text" }] : null,
        customData,
      });
      if (labelText !== undefined) out.push(labelChild(id, labelText));
    } else if (sk.type === "frame") {
      for (const child of (sk.children as string[] | undefined) ?? []) frameOf.set(child, id);
      out.push({ id, type: "frame", name: (sk.name as string | undefined) ?? null, ...geo, customData });
    } else if (sk.type === "text") {
      const text = String(sk.text ?? "");
      out.push({ id, type: "text", text, originalText: text, ...geo, customData });
    } else {
      out.push({
        id,
        type: String(sk.type),
        ...geo,
        boundElements: labelText !== undefined ? [{ id: `${id}__label`, type: "text" }] : null,
        customData,
      });
      if (labelText !== undefined) out.push(labelChild(id, labelText));
    }
  }
  return out.map((el) => (frameOf.has(el.id) ? { ...el, frameId: frameOf.get(el.id) } : el));
};

// ── 共用檢查 ─────────────────────────────────────────────────────────────────

/** 鐵律：全部批次亮相後的累積場景 ≡ 一次到位。 */
function expectInvariant(
  existing: readonly ExcalidrawElementLike[],
  skeletons: readonly SkeletonElement[],
  mode: ApplyMode,
): void {
  const plan = planBatches(existing, skeletons, mode, fakeConvert);
  const oneShot = applySkeletonToElements(existing, skeletons, mode, fakeConvert);
  expect(cumulativeScene(plan, plan.batches.length)).toEqual(oneShot);
}

/**
 * 每一拍都是合法場景：容器綁定（containerId）與箭頭兩端（start/endBinding）在每一拍
 * 的累積場景內都解析得到，且每一拍是下一拍的「保序子序列」（元素只增不減、不換位）。
 * frameId 與 boundElements 的「向前指涉」刻意不查——節點先於外框登場是拍板的順序
 * （決策第 3 條），Excalidraw 對暫缺的 frame／boundElements 指涉可容忍；
 * 真畫布的視覺驗證屬 e2e 階段。
 */
function expectLegalPrefixes(plan: BatchPlan): void {
  let prev = cumulativeScene(plan, 0);
  for (let k = 1; k <= plan.batches.length; k += 1) {
    const scene = cumulativeScene(plan, k);
    const ids = new Set(scene.map((el) => el.id));
    for (const el of scene) {
      if (el.containerId !== undefined && el.containerId !== null) {
        expect(ids.has(el.containerId)).toBe(true);
      }
      if (el.startBinding) expect(ids.has(el.startBinding.elementId)).toBe(true);
      if (el.endBinding) expect(ids.has(el.endBinding.elementId)).toBe(true);
    }
    // 保序子序列：上一拍的元素在這一拍全數在場、相對順序不變
    const inPrev = new Set(prev);
    expect(scene.filter((el) => inPrev.has(el))).toEqual(prev);
    prev = scene;
  }
}

// ── 單元案例（真轉換器）────────────────────────────────────────────────────────

const K_MAIN = "bridge/拍發票自動記帳";
const K_GONE = "bridge/待移除節點";

const draftSkeletons: SkeletonElement[] = [
  { semanticKey: "bridge/甲", type: "rectangle", label: "甲" },
  { semanticKey: "bridge/乙", type: "rectangle", label: "乙" },
  {
    semanticKey: "bridge/edge:甲->乙",
    type: "arrow",
    start: { semanticKey: "bridge/甲" },
    end: { semanticKey: "bridge/乙" },
    label: "去",
  },
];

/** 真轉換器輸出的綁定文字子元素 id 是隨機的：以「誰的字」正規化後才能跨呼叫比對。 */
function normalizedIds(elements: readonly ExcalidrawElementLike[]): string[] {
  return elements.map((el) =>
    el.containerId !== undefined && el.containerId !== null ? `label-of:${el.containerId}` : el.id,
  );
}

describe("planBatches — draft（真轉換器）", () => {
  it("base＝原場景；批次＝語意單位（框連它的字、箭頭連它的標籤），節點先於箭頭", () => {
    const human = rect("h1");
    const plan = planBatches([human], draftSkeletons, "draft", realConvert);

    expect(plan.base).toContain(human);
    expect(plan.base.length).toBe(1);
    expect(plan.batches.length).toBe(3);
    // 每批第一個是根元素、其餘是以 containerId 綁在根上的文字子元素
    for (const batch of plan.batches) {
      const root = batch[0];
      for (const child of batch.slice(1)) expect(child.containerId).toBe(root.id);
    }
    // 順序：兩個節點單位在前、箭頭單位最後
    expect(plan.batches[0][0].id).toBe(canonicalId("bridge/甲"));
    expect(plan.batches[1][0].id).toBe(canonicalId("bridge/乙"));
    expect(plan.batches[2][0].type).toBe("arrow");

    expectLegalPrefixes(plan);
    // 與一次到位等價（真轉換器的文字子元素 id 隨機，正規化後比對）
    const oneShot = applySkeletonToElements([human], draftSkeletons, "draft", realConvert);
    expect(normalizedIds(cumulativeScene(plan, plan.batches.length))).toEqual(normalizedIds(oneShot));
  });

  it("frame 存在時順序為節點 → 外框 → 箭頭", () => {
    const sk: SkeletonElement[] = [
      { semanticKey: "bridge/甲", type: "rectangle", label: "甲", frameKey: "bridge/框" },
      { semanticKey: "bridge/框", type: "frame", label: "框" },
      {
        semanticKey: "bridge/e",
        type: "arrow",
        start: { semanticKey: "bridge/甲" },
        end: { semanticKey: "bridge/甲" },
      },
    ];
    const plan = planBatches([], sk, "draft", realConvert);
    const rootTypes = plan.batches.map((batch) => batch[0].type);
    expect(rootTypes.indexOf("frame")).toBeGreaterThan(rootTypes.indexOf("rectangle"));
    expect(rootTypes.indexOf("arrow")).toBeGreaterThan(rootTypes.indexOf("frame"));
  });
});

describe("planBatches — replace（真轉換器）", () => {
  it("base＝清掉同 frameTag 舊 AI 元素後的場景；人畫與他圖元素一根不動", () => {
    const human = rect("h1", { x: 500, y: 500 });
    const oldAi = canonicalAiRect(K_MAIN);
    const oldAiText = boundText("old-1-t", oldAi.id, "拍發票自動記帳");
    const otherAi = canonicalAiRect("c4-context/使用者");
    const plan = planBatches([human, oldAi, oldAiText, otherAi], draftSkeletons, "replace", realConvert);

    expect(plan.base).toContain(human);
    expect(plan.base).toContain(otherAi);
    expect(plan.base.find((el) => el.id === oldAi.id)).toBeUndefined();
    expect(plan.base.find((el) => el.id === "old-1-t")).toBeUndefined();
    expectLegalPrefixes(plan);
  });
});

describe("planBatches — update（真轉換器）", () => {
  it("移除與就地改字進 base（一次到位），只有新鍵元素分批登場", () => {
    const kept = canonicalAiRect(K_MAIN, { x: 30, y: 40 });
    const keptText = boundText(`${kept.id}__t`, kept.id, "舊字");
    const gone = canonicalAiRect(K_GONE);
    const human = rect("h1");
    const sk: SkeletonElement[] = [
      { semanticKey: K_MAIN, type: "rectangle", label: "新字" },
      { semanticKey: "bridge/新節點", type: "rectangle", label: "新節點" },
    ];
    const plan = planBatches([human, kept, keptText, gone], sk, "update", realConvert);

    // base：消失鍵移除、同鍵就地改字（位置不動）、人畫保留
    expect(plan.base.find((el) => el.id === gone.id)).toBeUndefined();
    expect(plan.base).toContain(human);
    const keptInBase = plan.base.find((el) => el.id === kept.id);
    expect(keptInBase?.x).toBe(30);
    expect(plan.base.find((el) => el.containerId === kept.id)?.text).toBe("新字");
    // 批次：只有新鍵的語意單位
    expect(plan.batches.length).toBe(1);
    expect(plan.batches[0][0].id).toBe(canonicalId("bridge/新節點"));
    expectLegalPrefixes(plan);

    const oneShot = applySkeletonToElements([human, kept, keptText, gone], sk, "update", realConvert);
    expect(normalizedIds(cumulativeScene(plan, plan.batches.length))).toEqual(normalizedIds(oneShot));
  });

  it("沒有新鍵時 batches 為空、base 即完整結果", () => {
    const kept = canonicalAiRect(K_MAIN);
    const sk: SkeletonElement[] = [{ semanticKey: K_MAIN, type: "rectangle", label: "改字" }];
    const plan = planBatches([kept], sk, "update", realConvert);
    expect(plan.batches).toEqual([]);
    expect(plan.base.map((el) => el.id)).toContain(kept.id);
  });
});

describe("planBatches — Mermaid 補鍵骨架（已轉換路徑，真轉換器）", () => {
  const mte = () => [
    { id: "A", type: "rectangle", x: 0, y: 0, width: 120, height: 60, label: { text: "拍發票" } },
    { id: "B", type: "rectangle", x: 0, y: 150, width: 120, height: 60, label: { text: "入帳" } },
    { id: "A_B", type: "arrow", x: 60, y: 60, width: 0, height: 90, start: { id: "A" }, end: { id: "B" } },
  ];

  it("整批替換語意（重畫不疊影）；頂層 semanticKey 剝掉不殘留；批次帶 AI 標記", () => {
    const tagged = tagImportedSkeletons(mte(), "bridge");
    const human = rect("h1");
    const oldAi = canonicalAiRect("bridge/舊圖節點");
    const otherAi = canonicalAiRect("c4-context/使用者");

    const plan = planBatches([human, oldAi, otherAi], tagged, "draft", realConvert);

    expect(plan.base).toContain(human);
    expect(plan.base).toContain(otherAi);
    expect(plan.base.find((el) => el.id === oldAi.id)).toBeUndefined(); // 同 frameTag 舊 AI 清掉

    const painted = plan.batches.flat();
    expect(painted.every((el) => !("semanticKey" in el))).toBe(true); // 驗證欄位不殘留
    const roots = plan.batches.map((batch) => batch[0]);
    for (const root of roots) {
      expect((root.customData as { jarvis: { frameTag: string } }).jarvis.frameTag).toBe("bridge");
    }
    expect(plan.batches.length).toBe(3); // 兩個框（各連它的字）＋一條箭頭
    expectLegalPrefixes(plan);
  });
});

// ── 性質測試（決定性假轉換器＋種子亂數，三模式）────────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const intUpTo = (rnd: () => number, n: number): number => Math.floor(rnd() * n);
const pick = <T,>(rnd: () => number, xs: readonly T[]): T => xs[intUpTo(rnd, xs.length)];

const NODE_TYPES = ["rectangle", "ellipse", "diamond", "text"] as const;
const KEY_POOL = Array.from({ length: 8 }, (_, i) => `gen/節點${i}`);

/** 生一批合法草稿：節點（可掛 frame）、至多一個 frame、若干箭頭（端點都在批內節點）。 */
function genSkeletons(rnd: () => number): SkeletonElement[] {
  const nodeCount = 1 + intUpTo(rnd, 5);
  const keys = [...KEY_POOL].sort(() => rnd() - 0.5).slice(0, nodeCount);
  const hasFrame = rnd() < 0.4;
  const nodes: SkeletonElement[] = keys.map((key) => ({
    semanticKey: key,
    type: pick(rnd, NODE_TYPES),
    ...(rnd() < 0.7 ? { label: `字${key.slice(-2)}` } : {}),
    ...(hasFrame && rnd() < 0.5 ? { frameKey: "gen/框0" } : {}),
  }));
  const frames: SkeletonElement[] = hasFrame
    ? [{ semanticKey: "gen/框0", type: "frame", label: "框" }]
    : [];
  const arrowCount = intUpTo(rnd, 3);
  const arrows: SkeletonElement[] = Array.from({ length: arrowCount }, (_, i) => ({
    semanticKey: `gen/箭${i}`,
    type: "arrow",
    start: { semanticKey: pick(rnd, keys) },
    end: { semanticKey: pick(rnd, keys) },
    ...(rnd() < 0.5 ? { label: `L${i}` } : {}),
  }));
  return [...nodes, ...frames, ...arrows];
}

/** 生一個場景：人畫元素、同圖既有 AI 元素（部分帶綁定文字、含一條 AI 箭頭）、他圖 AI 元素。 */
function genExisting(rnd: () => number): ExcalidrawElementLike[] {
  const els: ExcalidrawElementLike[] = [];
  for (let i = 0; i < intUpTo(rnd, 3); i += 1) els.push(rect(`h${i}`, { x: i * 10, y: 900 }));
  const aiKeys = KEY_POOL.filter(() => rnd() < 0.5);
  for (const key of aiKeys) {
    const el = canonicalAiRect(key, { x: intUpTo(rnd, 400), y: intUpTo(rnd, 400) });
    els.push(el);
    if (rnd() < 0.6) els.push(boundText(`${el.id}__t`, el.id, `舊${key.slice(-2)}`));
  }
  if (aiKeys.length >= 2 && rnd() < 0.5) {
    els.push(
      arrow("sb__gen/舊箭", canonicalId(aiKeys[0]), canonicalId(aiKeys[1]), {
        customData: aiMeta("gen/舊箭"),
      }),
    );
  }
  els.push(canonicalAiRect("other/別張圖", { x: 700, y: 700 }));
  return els;
}

describe("planBatches — 鐵律性質測試（base＋全部批次 ≡ 一次到位；三模式）", () => {
  const MODES: ApplyMode[] = ["draft", "replace", "update"];
  it.each(MODES)("%s：任意合法輸入下累積結果與一次到位深等，且每拍前綴合法", (mode) => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const rnd = mulberry32(seed * 7919 + MODES.indexOf(mode));
      const skeletons = genSkeletons(rnd);
      const existing = genExisting(rnd);
      expectInvariant(existing, skeletons, mode);
      expectLegalPrefixes(planBatches(existing, skeletons, mode, fakeConvert));
    }
  });

  it("純函式：深凍結的輸入不被就地修改", () => {
    const rnd = mulberry32(42);
    const skeletons = deepFreeze(genSkeletons(rnd));
    const existing = deepFreeze(genExisting(rnd));
    for (const mode of MODES) {
      expect(() => planBatches(existing, skeletons, mode, fakeConvert)).not.toThrow();
    }
  });

  it("Mermaid 補鍵骨架：base＋批次 ≡ 清舊＋整批轉換（已轉換路徑的等價式）", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const rnd = mulberry32(seed * 104729);
      const raw = Array.from({ length: 1 + intUpTo(rnd, 5) }, (_, i) => ({
        id: `N${i}`,
        type: pick(rnd, ["rectangle", "ellipse"] as const),
        x: intUpTo(rnd, 300),
        y: intUpTo(rnd, 300),
        width: 100,
        height: 60,
        ...(rnd() < 0.8 ? { label: { text: `節${i}` } } : {}),
      }));
      const tagged = tagImportedSkeletons(raw, "gen");
      const existing = genExisting(rnd);
      const plan = planBatches(existing, tagged, "draft", fakeConvert);
      const stripped = tagged.map(({ semanticKey: _k, ...rest }) => rest);
      const expected = [
        ...existing.filter((el) => {
          const meta = (el.customData as { jarvis?: { frameTag?: string } } | undefined)?.jarvis;
          const isGen = meta?.frameTag === "gen" && el.id === `sb__${(meta as { semanticKey?: string }).semanticKey}`;
          const parentDoomed = el.containerId?.startsWith("sb__gen/") ?? false;
          return !isGen && !parentDoomed;
        }),
        ...fakeConvert(stripped as Parameters<ConvertFn>[0], { regenerateIds: false }),
      ];
      expect(cumulativeScene(plan, plan.batches.length)).toEqual(expected);
    }
  });
});
