// D8 分批上畫中斷後「按繼續補完」：scene-bridge 半段的測試。
//
// 白話：AI 分批畫圖被人打斷後，使用者可以要求「把剩下的畫完」。續畫的權威機制是
// spec/09 ADR-12 軌一「整批替換」——先清掉同 frame 標記下的舊 AI 元素、再把整張圖的
// AI 元素全數重上，絕不疊影、不碰人畫元素。視覺上做了優化：已完成的批次直接就位、
// 只有還沒上過的批次逐批登場，但機制仍是整批替換（人動過的 AI 元素會被清掉重上，
// 這是規格拍板行為）。
import "./domStub";
import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import { rect, canonicalAiRect, canonicalId, deepFreeze } from "./fixtures";
import type {
  ApplyBatchJob,
  ApplyOutcome,
  ConvertFn,
  ExcalidrawApiLike,
  ExcalidrawElementLike,
  SkeletonElement,
} from "../../src/scene-bridge/types";
import {
  applySkeleton,
  bindSceneBridgeForTest,
  hasPendingResume,
  loadSceneDocument,
  resumeInterruptedDrawing,
  unbindSceneBridge,
  watchPendingResume,
} from "../../src/scene-bridge/index";
import { SceneApplyError } from "../../src/scene-bridge/errors";
import { planResume, type PendingResume } from "../../src/scene-bridge/resumeDrawing";
import { cumulativeScene, type BatchPlan } from "../../src/scene-bridge/planBatches";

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
  // 模擬「人直接在畫布上動手」：不經 updateScene 計數，直接替換元素陣列。
  const humanEdit = (fn: (els: ExcalidrawElementLike[]) => ExcalidrawElementLike[]): void => {
    elements = fn([...elements]);
  };
  return { api, updates, current: () => elements, humanEdit };
}

const fakeDeps = () => ({
  convert: realConvert,
  exportToSvg: async () => ({ outerHTML: "<svg/>" }) as unknown as SVGSVGElement,
  exportToBlob: async () => new Blob([""], { type: "image/png" }),
  parseMermaid: async () => ({ elements: [] }),
});

/** 五個語意單位的草稿：四個框（各連它的字）＋一條箭頭 → 5 批、共 9 個元素。 */
const fiveUnitDraft: SkeletonElement[] = [
  { semanticKey: "flow/甲", type: "rectangle", label: "甲" },
  { semanticKey: "flow/乙", type: "rectangle", label: "乙" },
  { semanticKey: "flow/丙", type: "rectangle", label: "丙" },
  { semanticKey: "flow/丁", type: "rectangle", label: "丁" },
  {
    semanticKey: "flow/edge:甲->乙",
    type: "arrow",
    start: { semanticKey: "flow/甲" },
    end: { semanticKey: "flow/乙" },
  },
];

/** 呈現者：畫前 k 批就被人打斷。 */
const paintThenInterrupt =
  (k: number) =>
  async (job: ApplyBatchJob): Promise<ApplyOutcome> => {
    for (let i = 0; i < k; i += 1) job.paintBatch(job.batches[i], i);
    return { status: "interrupted", drawnBatches: k, totalBatches: job.batches.length };
  };

/** 呈現者：一口氣畫完。 */
const paintAll = async (job: ApplyBatchJob): Promise<ApplyOutcome> => {
  job.batches.forEach((batch, index) => job.paintBatch(batch, index));
  return { status: "completed" };
};

/**
 * 場景的決定性簽名：AI 元素以語意鍵識別、綁定文字以「掛在哪個鍵下」識別（文字子元素
 * 的 id 由轉換器隨機生成，跨兩次轉換不可比），連同型別、文字與座標排序後比對。
 * 兩份場景簽名相等＝「同一張圖」（決定性斷言用）。
 */
function signature(elements: readonly ExcalidrawElementLike[]): string[] {
  const semanticKeyOf = (el: ExcalidrawElementLike | undefined): string | undefined =>
    (el?.customData?.jarvis as { semanticKey?: string } | undefined)?.semanticKey;
  return elements
    .map((el) => {
      const own = semanticKeyOf(el);
      const container = el.containerId
        ? elements.find((p) => p.id === el.containerId)
        : undefined;
      const key =
        own ?? (container ? `text-of:${semanticKeyOf(container) ?? container.id}` : `raw:${el.id}`);
      return `${key}|${el.type}|${el.text ?? ""}|${el.x},${el.y},${el.width},${el.height}`;
    })
    .sort();
}

/** 唯一性斷言：元素 id 不重複，且同 frame 的 AI 元素語意鍵不重複（絕不疊影）。 */
function expectNoDoubleImage(elements: readonly ExcalidrawElementLike[], frameTag: string): void {
  const ids = elements.map((el) => el.id);
  expect(new Set(ids).size).toBe(ids.length);
  const keys = elements
    .map((el) => el.customData?.jarvis as { semanticKey?: string; frameTag?: string } | undefined)
    .filter((meta) => meta?.frameTag === frameTag)
    .map((meta) => meta?.semanticKey);
  expect(new Set(keys).size).toBe(keys.length);
}

/** 未中斷的參考結果：同樣起點、一次到位畫完的場景簽名。 */
async function referenceSignature(initial: ExcalidrawElementLike[]): Promise<string[]> {
  const ref = fakeApi(initial);
  bindSceneBridgeForTest(ref.api, fakeDeps());
  await applySkeleton(fiveUnitDraft, "draft");
  const sig = signature(ref.current());
  unbindSceneBridge();
  return sig;
}

describe("resumeInterruptedDrawing：中斷後按繼續補完（facade）", () => {
  beforeEach(() => unbindSceneBridge());

  it("路徑一：中斷 → 繼續 → 完成——最終場景與未中斷時一致（決定性）、絕不疊影、人畫元素存活", async () => {
    const reference = await referenceSignature([rect("h1")]);

    const { api, current } = fakeApi([rect("h1")]);
    bindSceneBridgeForTest(api, fakeDeps());
    const outcome = await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 2, totalBatches: 5 });
    expect(hasPendingResume()).toBe(true);

    const resumed = await resumeInterruptedDrawing(paintAll);
    expect(resumed).toEqual({ status: "completed" });
    expect(hasPendingResume()).toBe(false);
    expect(signature(current())).toEqual(reference);
    expectNoDoubleImage(current(), "flow");
    expect(current().some((el) => el.id === "h1")).toBe(true);
  });

  it("路徑二：中斷 → 繼續 → 再中斷 → 再繼續 → 完成——進度以全圖計、最終仍與未中斷一致", async () => {
    const reference = await referenceSignature([]);

    const { api, current } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(1));

    // 第一次繼續：再畫 2 批又被打斷——回報的進度是「整張圖」的進度（1＋2／5）
    const second = await resumeInterruptedDrawing(paintThenInterrupt(2));
    expect(second).toEqual({ status: "interrupted", drawnBatches: 3, totalBatches: 5 });
    expect(hasPendingResume()).toBe(true);

    const third = await resumeInterruptedDrawing(paintAll);
    expect(third).toEqual({ status: "completed" });
    expect(signature(current())).toEqual(reference);
    expectNoDoubleImage(current(), "flow");
  });

  it("路徑三：中斷 → 不繼續——場景維持合法前綴，可續畫狀態保留但不自動動作", async () => {
    const { api, current } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    const frozen = current();
    expect(hasPendingResume()).toBe(true);
    // 沒有任何呼叫 → 場景原樣不動（前 2 批＝4 個元素）
    expect(current()).toBe(frozen);
    expect(current().length).toBe(4);
  });

  it("中斷期間人畫了新東西：繼續後人畫元素原樣存活、AI 部分與未中斷一致", async () => {
    const reference = await referenceSignature([]);

    const { api, current, humanEdit } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));

    const humanRect = rect("human-during-pause", { x: 500, y: 500 });
    humanEdit((els) => [...els, humanRect]);

    await resumeInterruptedDrawing(paintAll);
    const finalHuman = current().find((el) => el.id === "human-during-pause");
    expect(finalHuman).toEqual(humanRect); // 原樣存活，一個欄位都沒被動
    // AI 部分（人畫那顆以外）與未中斷的參考結果一致
    const aiOnly = current().filter((el) => el.id !== "human-during-pause");
    expect(signature(aiOnly)).toEqual(reference);
    expectNoDoubleImage(current(), "flow");
  });

  it("中斷期間人動過 AI 元素：依 ADR-12 整批替換——該元素被清掉重上（回到計畫位置），不疊影", async () => {
    const reference = await referenceSignature([]);

    const { api, current, humanEdit } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));

    // 人把已畫上的「甲」搬到很遠的地方（id 仍正典 → 仍是 AI 元素）
    const target = canonicalId("flow/甲");
    humanEdit((els) => els.map((el) => (el.id === target ? { ...el, x: 9999, y: 9999 } : el)));

    await resumeInterruptedDrawing(paintAll);
    // 整批替換語意：搬動被覆蓋，最終與未中斷結果完全一致（甲回到計畫位置）
    expect(signature(current())).toEqual(reference);
    expectNoDoubleImage(current(), "flow");
  });

  it("0 批就被打斷（畫布上還沒有這張圖）：不記續畫入口，與引擎「卷宗不記條目」對齊", async () => {
    // 引擎那頭（drawCommit G1-3）對 0 批中斷刻意不記條目、不 commit——畫布上根本沒有
    // 這張圖。bridge 這頭若照記續畫入口，續畫完成的圖在 session 裡就沒有條目，下一輪
    // 引擎會走 draft 軌（不清舊）重畫同一張圖 → 重複 id 疊影（違反 ADR-12 絕不疊影）。
    // 所以 0 批中斷＝沒有可續畫的圖：不記入口，之後按繼續 fail-closed。
    const { api, current } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    const outcome = await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(0));
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 0, totalBatches: 5 });
    expect(current().length).toBe(0); // 底座空、一批都沒畫

    expect(hasPendingResume()).toBe(false);
    await expect(resumeInterruptedDrawing(paintAll)).rejects.toThrow(SceneApplyError);
    expect(current().length).toBe(0); // fail-closed：場景不動
  });

  it("回歸（查證 A1）：0 批中斷後、下一輪 draft 軌重畫同一張圖——恰好一份、絕不疊影", async () => {
    const reference = await referenceSignature([]);

    const { api, current } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(0));
    // 0 批中斷後不能留續畫入口（見上一條）；引擎側 session 沒有這張圖的條目，
    // 下一輪對同一張圖會走 draft 軌重畫——draft 軌不清舊元素，畫布上必須「還沒有這張圖」。
    expect(hasPendingResume()).toBe(false);

    await applySkeleton(fiveUnitDraft, "draft", paintAll);
    expect(signature(current())).toEqual(reference); // 與一次到位完全一致（恰好一份）
    expectNoDoubleImage(current(), "flow");
  });

  it("沒有可續畫的圖時 fail-closed：丟 SceneApplyError，場景不動", async () => {
    const { api, current } = fakeApi([rect("h1")]);
    bindSceneBridgeForTest(api, fakeDeps());
    const snapshot = current();
    await expect(resumeInterruptedDrawing(paintAll)).rejects.toThrow(SceneApplyError);
    expect(current()).toBe(snapshot);
  });

  it("新的上畫開跑會作廢舊的續畫狀態：之後按繼續 fail-closed", async () => {
    const { api } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    expect(hasPendingResume()).toBe(true);

    // 下一輪畫了另一張圖（一次到位）→ 舊的續畫狀態作廢
    await applySkeleton(
      [
        { semanticKey: "other/A", type: "rectangle", label: "A" },
        { semanticKey: "other/B", type: "rectangle", label: "B" },
      ],
      "draft",
      paintAll,
    );
    expect(hasPendingResume()).toBe(false);
    await expect(resumeInterruptedDrawing(paintAll)).rejects.toThrow(SceneApplyError);
  });

  it("檔案櫃載回整份場景也會作廢續畫狀態", async () => {
    const { api } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    expect(hasPendingResume()).toBe(true);
    loadSceneDocument({ elements: [rect("from-cabinet")] });
    expect(hasPendingResume()).toBe(false);
  });

  it("watchPendingResume：訂閱可續畫狀態——訂閱當下同步現況、記下與作廢各通知一次、退訂後不再通知", async () => {
    const { api } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    const seen: boolean[] = [];
    const unwatch = watchPendingResume((has) => seen.push(has));
    expect(seen).toEqual([false]); // 訂閱當下先同步一次現況（AppShell 開頁時對齊）

    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    expect(seen.at(-1)).toBe(true); // 中斷入口記下 → 通知「有得續畫」

    await resumeInterruptedDrawing(paintAll);
    expect(seen.at(-1)).toBe(false); // 續畫完成作廢 → 通知「作廢」（AppShell 據此收按鈕）

    unwatch();
    const countAfterUnwatch = seen.length;
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    expect(seen.length).toBe(countAfterUnwatch); // 退訂後不再收到通知
  });

  it("續畫途中某拍拋錯：場景還原到續畫前、續畫狀態保留、錯誤原樣往外丟——之後可以再試", async () => {
    const reference = await referenceSignature([]);

    const { api, current } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft", paintThenInterrupt(2));
    const preResume = current();

    await expect(
      resumeInterruptedDrawing(async (job) => {
        job.paintBatch(job.batches[0], 0); // 畫了一批後排程炸掉
        throw new Error("resume boom");
      }),
    ).rejects.toThrow("resume boom");
    expect(current()).toEqual(preResume); // fail-closed：不留半調子
    expect(hasPendingResume()).toBe(true);

    await resumeInterruptedDrawing(paintAll); // 再試一次能畫完
    expect(signature(current())).toEqual(reference);
  });

  it("update 軌中斷後繼續：人搬過的既有元素保持原位（軌二語意），新元素補完不疊影", async () => {
    // 第一輪：整張畫完（draft）
    const { api, current, humanEdit } = fakeApi([]);
    bindSceneBridgeForTest(api, fakeDeps());
    await applySkeleton(fiveUnitDraft, "draft");

    // 人把「乙」搬走（跨輪之間的人為排版，update 軌必須尊重）
    const moved = canonicalId("flow/乙");
    humanEdit((els) => els.map((el) => (el.id === moved ? { ...el, x: 777, y: 777 } : el)));

    // 第二輪：update 草稿＝原有各鍵＋兩個新鍵；畫 1 批新元素後被打斷，再繼續畫完
    const updateDraft: SkeletonElement[] = [
      ...fiveUnitDraft,
      { semanticKey: "flow/戊", type: "rectangle", label: "戊" },
      { semanticKey: "flow/己", type: "rectangle", label: "己" },
    ];
    // F2c 之後 update 軌一個單位＝進場＋落定兩幀：畫 2 幀＝第 1 個新單位落定後被打斷。
    // 呈現者回報的是幀數，facade 對外換回單位數（畫到第 1／2 段）。
    const outcome = await applySkeleton(updateDraft, "update", paintThenInterrupt(2));
    expect(outcome).toEqual({ status: "interrupted", drawnBatches: 1, totalBatches: 2 });

    await resumeInterruptedDrawing(paintAll);
    // 搬過的「乙」還在人放的位置（update 軌就地保留，續畫的整批替換重上的是計畫版本，
    // 而計畫版本本來就承襲了人搬後的位置）
    const rectYi = current().find((el) => el.id === moved);
    expect(rectYi?.x).toBe(777);
    // 新鍵元素全數到齊、不疊影
    expect(current().some((el) => el.id === canonicalId("flow/戊"))).toBe(true);
    expect(current().some((el) => el.id === canonicalId("flow/己"))).toBe(true);
    expectNoDoubleImage(current(), "flow");
  });
});

describe("planResume（純函式）", () => {
  it("依 ADR-12 軌一組續畫計畫：清同 frame 的 AI 元素、保留人畫與他圖元素，不就地修改輸入", () => {
    const human = rect("h1");
    const otherFrame = canonicalAiRect("other/X");
    const a1 = canonicalAiRect("g/一");
    const a2 = canonicalAiRect("g/二", { x: 200 });
    const plan: BatchPlan = deepFreeze({
      base: [human, otherFrame],
      added: [a1, a2],
      batches: [[a1], [a2]],
    });
    const pending: PendingResume = deepFreeze({ frameTag: "g", plan, drawnUnits: 1 });
    // 中斷當下的場景：底座＋第一批；人趁機又畫了一顆
    const humanNew = rect("h2", { x: 400 });
    const currentScene = deepFreeze([human, otherFrame, a1, humanNew]);

    const resumePlan = planResume(currentScene, pending);
    // 底座＝人畫＋他圖元素（同 frame 的 a1 被清掉），added／batches 原計畫不變
    expect(resumePlan.base.map((el) => el.id)).toEqual(["h1", canonicalId("other/X"), "h2"]);
    expect(resumePlan.added).toBe(plan.added);
    expect(resumePlan.batches).toBe(plan.batches);
    // 全批亮相＝底座＋全部 added：無重複 id
    const finalScene = cumulativeScene(resumePlan, resumePlan.batches.length);
    const ids = finalScene.map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("update 軌的底座 AI 元素（同 frame、住在 base 裡）會以計畫版本重上——不因人在中斷期間亂動而漂移", () => {
    const human = rect("h1");
    const kept = canonicalAiRect("g/舊", { x: 10, y: 10 });
    const a1 = canonicalAiRect("g/新一");
    const plan: BatchPlan = deepFreeze({
      base: [human, kept],
      added: [a1],
      batches: [[a1]],
    });
    const pending: PendingResume = deepFreeze({ frameTag: "g", plan, drawnUnits: 0 });
    // 人在中斷期間把 kept 搬走了（場景裡的版本 x=999）
    const movedKept = { ...kept, x: 999 };
    const currentScene = deepFreeze([human, movedKept]);

    const resumePlan = planResume(currentScene, pending);
    // base 裡的 kept 是「計畫版本」（x=10），人搬的版本已被整批替換清掉
    const keptInBase = resumePlan.base.find((el) => el.id === canonicalId("g/舊"));
    expect(keptInBase?.x).toBe(10);
    expect(resumePlan.base.filter((el) => el.id === canonicalId("g/舊")).length).toBe(1);
  });
});
