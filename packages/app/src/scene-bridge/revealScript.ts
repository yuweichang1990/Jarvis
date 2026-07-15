// 上畫幀序列（F2b 游標手勢 ＋ F2c 語意差異動畫；研究構想 05-1、10-1）。
//
// 白話：分批計畫（BatchPlan）說「哪些元素、分幾個語意單位登場」；這支純函式把它
// 展開成「一拍一幀」的演出腳本——每幀是一次 updateScene 要上的完整場景：
//   - update 軌（跨輪改圖）：被移除的元素先「淡出」（透明度階梯下降）再移除，
//     新元素先半透明「進場」、下一幀原樣「落定」，沒動的元素原地不動（同參照，
//     零觸碰）——這次改了什麼，用眼睛就看得見。
//   - draft／replace 軌（首繪）：一幀＝一個單位落定，不加淡入——首繪的儀式感來自
//     節奏與峰值排序（peakOrder），畫面保持乾脆。
// 每幀帶 unitsCompleted（畫完這幀後幾個「語意單位」已完整落定）：幀只是視覺拍子，
// 對引擎回報進度與續畫紀錄一律換回單位數（unitsCompletedAt）。
// reduced-motion 不歸這裡管：節奏器會把全部幀同步一次畫完，最後一幀就是完整結果。
//
// 鐵律不變（測試把關）：最後一幀恆等於一次到位的結果（[...base, ...added]，原參照
// 原透明度）；中間幀的透明度覆寫只做在「delta 元素」的複本上，絕不動人畫元素。
import { batchLabelOf, cumulativeScene, type BatchPlan } from "./planBatches";
import type { ApplyMode, CursorGesture, ExcalidrawElementLike } from "./types";

/** 淡出的透明度階梯（被移除元素在移除前逐拍變淡）。 */
export const FADE_OUT_OPACITY_STEPS: readonly number[] = [60, 25];

/** 淡入的進場透明度（新單位先半透明亮相，下一拍回原樣）。 */
export const FADE_IN_OPACITY = 45;

/** 演出腳本的一幀：一次 updateScene 的完整場景＋（可選）游標手勢＋單位進度。 */
export interface RevealStep {
  label?: string;
  cursor?: CursorGesture;
  elements: ExcalidrawElementLike[];
  /** 畫完這幀後，已完整落定的語意單位數（引擎進度與續畫都以此計）。 */
  unitsCompleted: number;
}

export interface RevealScript {
  /** 進呈現者前先一次上畫的場景；null＝不預上（update 軌有淡出時，底座要等淡出演完）。 */
  opening: ExcalidrawElementLike[] | null;
  steps: RevealStep[];
  /** 動畫標記：本輪淡入（新登場）的元素 id。只含 delta，人畫元素絕不入列。 */
  fadeInIds: string[];
  /** 動畫標記：本輪淡出後移除的元素 id。只含 delta，人畫元素絕不入列。 */
  fadeOutIds: string[];
}

function centerOf(el: ExcalidrawElementLike): { x: number; y: number } {
  return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
}

/**
 * 單位的游標手勢（場景座標）：節點單位＝指向根元素中心的點；箭頭單位＝從起點元素
 * 中心滑到終點元素中心的線段（綁定解不開就退回箭頭自身的兩端，游標仍有落點）。
 */
export function cursorGestureOfUnit(
  unit: readonly ExcalidrawElementLike[],
  byId: ReadonlyMap<string, ExcalidrawElementLike>,
): CursorGesture {
  const root = unit[0];
  if (root.type === "arrow") {
    const startEl = root.startBinding ? byId.get(root.startBinding.elementId) : undefined;
    const endEl = root.endBinding ? byId.get(root.endBinding.elementId) : undefined;
    return {
      kind: "segment",
      from: startEl !== undefined ? centerOf(startEl) : { x: root.x, y: root.y },
      to: endEl !== undefined ? centerOf(endEl) : { x: root.x + root.width, y: root.y + root.height },
    };
  }
  const center = centerOf(root);
  return { kind: "point", from: center, to: center };
}

/** 把場景中指定 id 的元素換成調過透明度的複本，其餘同參照（零觸碰）。 */
function withOpacity(
  elements: readonly ExcalidrawElementLike[],
  targetIds: ReadonlySet<string>,
  opacity: number,
): ExcalidrawElementLike[] {
  return elements.map((el) => (targetIds.has(el.id) ? { ...el, opacity } : el));
}

/** update 軌被移除的元素 id：在 before 場上、卻不在底座裡的那些（人畫元素必在底座）。 */
function removedIds(before: readonly ExcalidrawElementLike[], base: readonly ExcalidrawElementLike[]): string[] {
  const baseIds = new Set(base.map((el) => el.id));
  return before.filter((el) => !baseIds.has(el.id)).map((el) => el.id);
}

/** 每個單位兩幀：半透明進場（帶游標）→ 原樣落定。 */
function fadeInSteps(plan: BatchPlan, byId: ReadonlyMap<string, ExcalidrawElementLike>): RevealStep[] {
  return plan.batches.flatMap((unit, k) => {
    const label = batchLabelOf(unit);
    const unitIds = new Set(unit.map((el) => el.id));
    const landing = cumulativeScene(plan, k + 1);
    return [
      {
        label,
        cursor: cursorGestureOfUnit(unit, byId),
        elements: withOpacity(landing, unitIds, FADE_IN_OPACITY),
        unitsCompleted: k,
      },
      { label, elements: landing, unitsCompleted: k + 1 },
    ];
  });
}

/** 首繪（draft／replace）：一幀一單位落定，帶游標手勢。 */
function landingSteps(plan: BatchPlan, byId: ReadonlyMap<string, ExcalidrawElementLike>): RevealStep[] {
  return plan.batches.map((unit, k) => ({
    label: batchLabelOf(unit),
    cursor: cursorGestureOfUnit(unit, byId),
    elements: cumulativeScene(plan, k + 1),
    unitsCompleted: k + 1,
  }));
}

/** 把分批計畫展開成演出腳本。純函式：不碰場景、不就地修改輸入。 */
export function buildRevealScript(
  before: readonly ExcalidrawElementLike[],
  plan: BatchPlan,
  mode: ApplyMode,
): RevealScript {
  const byId = new Map<string, ExcalidrawElementLike>();
  for (const el of [...plan.base, ...plan.added]) byId.set(el.id, el);

  if (mode !== "update") {
    return { opening: plan.base, steps: landingSteps(plan, byId), fadeInIds: [], fadeOutIds: [] };
  }

  const fadeOutIds = removedIds(before, plan.base);
  const fadeInIds = plan.added.map((el) => el.id);
  const unitSteps = fadeInSteps(plan, byId);
  if (fadeOutIds.length === 0) {
    return { opening: plan.base, steps: unitSteps, fadeInIds, fadeOutIds };
  }
  const doomed = new Set(fadeOutIds);
  const fadeFrames: RevealStep[] = FADE_OUT_OPACITY_STEPS.map((opacity) => ({
    elements: withOpacity(before, doomed, opacity),
    unitsCompleted: 0,
  }));
  const baseFrame: RevealStep = { elements: [...plan.base], unitsCompleted: 0 };
  return { opening: null, steps: [...fadeFrames, baseFrame, ...unitSteps], fadeInIds, fadeOutIds };
}

/** 幀進度 → 單位進度：畫完 framesDrawn 幀時，已完整落定幾個語意單位。 */
export function unitsCompletedAt(script: RevealScript, framesDrawn: number): number {
  if (framesDrawn <= 0 || script.steps.length === 0) return 0;
  const index = Math.min(framesDrawn, script.steps.length) - 1;
  return script.steps[index].unitsCompleted;
}
