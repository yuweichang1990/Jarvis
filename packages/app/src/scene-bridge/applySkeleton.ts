// 場景套用機制分兩軌（T-17；權威定義：spec/09 ADR-12「場景套用機制分兩軌」段）：
// 軌一（draft／replace）＝同一輪內以圖為單位整批替換——先清同 frameTag 下的舊 AI
// 元素、再全數上新元素，絕不疊影；軌二（update）＝跨輪語意鍵 upsert——同鍵元素
// 就地改內容、不動位置與尺寸，草稿中消失的鍵其 AI 元素移除。兩軌都不碰人畫元素。
// 「AI 元素」的判準是 id 正典性規則（canonicalAiMetaOf，見 aiMeta.ts 檔頭 H1 說明）：
// 人複製出來的元素（標記殘留、id 非正典）一律視為人畫，不刪、不 upsert、不追蹤。
// 純函式：回傳新元素陣列，絕不就地修改輸入。
import { canonicalAiMetaOf } from "./aiMeta";
import { buildExcalidrawSkeletons, validateSkeletonBatch } from "./buildSkeletons";
import type { ApplyMode, ConvertFn, ExcalidrawElementLike, SkeletonElement } from "./types";

/** 收集某個 frameTag 下所有（正典）AI 元素的 id，連同其綁定文字子元素。 */
function collectAiIds(elements: readonly ExcalidrawElementLike[], frameTag: string): Set<string> {
  const ids = new Set<string>();
  for (const el of elements) {
    if (canonicalAiMetaOf(el)?.frameTag === frameTag) ids.add(el.id);
  }
  for (const el of elements) {
    if (el.containerId && ids.has(el.containerId)) ids.add(el.id);
  }
  return ids;
}

/** 整批替換的「清舊」半段：移除同 frameTag 的 AI 元素與其綁定文字，其他一概保留。 */
export function removeAiBatch(
  elements: readonly ExcalidrawElementLike[],
  frameTag: string,
): ExcalidrawElementLike[] {
  const doomed = collectAiIds(elements, frameTag);
  return elements.filter((el) => !doomed.has(el.id));
}

/**
 * 整批替換的「取出」半段（removeAiBatch 的補集）：只留同 frameTag 的 AI 元素與其
 * 綁定文字，順序照原陣列。中斷續畫（resumeDrawing.ts）用它從舊計畫撈出「這張圖
 * 該有的 AI 元素」整批重上。純函式：回傳新陣列。
 */
export function extractAiBatch(
  elements: readonly ExcalidrawElementLike[],
  frameTag: string,
): ExcalidrawElementLike[] {
  const wanted = collectAiIds(elements, frameTag);
  return elements.filter((el) => wanted.has(el.id));
}

function convertBatch(
  skeletons: readonly SkeletonElement[],
  convert: ConvertFn,
  opts: Parameters<typeof buildExcalidrawSkeletons>[1] = {},
): ExcalidrawElementLike[] {
  return convert(buildExcalidrawSkeletons(skeletons, opts), { regenerateIds: false });
}

/** 就地改內容：容器與箭頭改綁定文字子元素，text 元素改自身文字；位置尺寸 id 全不動。 */
function updateLabelInPlace(
  elements: ExcalidrawElementLike[],
  target: ExcalidrawElementLike,
  label: string | undefined,
): ExcalidrawElementLike[] {
  if (label === undefined) return elements;
  if (target.type === "text") {
    return elements.map((el) =>
      el.id === target.id ? { ...el, text: label, originalText: label } : el,
    );
  }
  return elements.map((el) =>
    el.containerId === target.id ? { ...el, text: label, originalText: label } : el,
  );
}

/**
 * 兩軌套用的計畫形：base＝移除與就地改字一次到位後的底座，added＝要新登場的元素。
 * 分批上畫（planBatches.ts）靠這個切面演出「底座先定、新元素分批長出來」；
 * 不變式：[...base, ...added] 恆等於一次到位的套用結果（applySkeletonToElements）。
 */
export interface SkeletonApplyPlan {
  base: ExcalidrawElementLike[];
  added: ExcalidrawElementLike[];
}

/**
 * 兩軌套用的純核心（計畫形）。existing 是當前場景元素，skeletons 是通過 skeleton-draft
 * schema 驗證的草稿元素，convert 是（可注入的）官方骨架轉換器。
 */
export function planSkeletonApplication(
  existing: readonly ExcalidrawElementLike[],
  skeletons: readonly SkeletonElement[],
  mode: ApplyMode,
  convert: ConvertFn,
): SkeletonApplyPlan {
  const frameTag = validateSkeletonBatch(skeletons);

  if (mode === "draft" || mode === "replace") {
    const base = mode === "replace" ? removeAiBatch(existing, frameTag) : [...existing];
    return { base, added: convertBatch(skeletons, convert) };
  }

  return planUpdateTrack(existing, skeletons, frameTag, convert);
}

/** update 軌：語意鍵 upsert（只以正典 AI 元素為對象，複製品不進這張表）。 */
function planUpdateTrack(
  existing: readonly ExcalidrawElementLike[],
  skeletons: readonly SkeletonElement[],
  frameTag: string,
  convert: ConvertFn,
): SkeletonApplyPlan {
  const aiByKey = new Map<string, ExcalidrawElementLike>();
  for (const el of existing) {
    const meta = canonicalAiMetaOf(el);
    if (meta?.frameTag === frameTag) aiByKey.set(meta.semanticKey, el);
  }
  const draftKeys = new Set(skeletons.map((sk) => sk.semanticKey));

  // 1. 移除「草稿中不再出現的鍵」的 AI 元素（含綁定文字子元素）。
  const removedIds = new Set<string>();
  for (const [key, el] of aiByKey) {
    if (!draftKeys.has(key)) removedIds.add(el.id);
  }
  // 1a.（審查 M2）保留的 AI 箭頭若其綁定端點在本批被移除，會變成懸空斷線——AI 畫
  //     的箭頭語意上依附兩端節點，端點沒了箭頭就沒有意義，連同移除（它是 AI 元素，
  //     不涉人畫）。人拉的箭頭不在此列——人畫元素一律不動。
  for (const el of existing) {
    const meta = canonicalAiMetaOf(el);
    if (meta?.frameTag !== frameTag || removedIds.has(el.id)) continue;
    const startGone = el.startBinding && removedIds.has(el.startBinding.elementId);
    const endGone = el.endBinding && removedIds.has(el.endBinding.elementId);
    if (startGone || endGone) removedIds.add(el.id);
  }
  for (const el of existing) {
    if (el.containerId && removedIds.has(el.containerId)) removedIds.add(el.id);
  }
  let next: ExcalidrawElementLike[] = existing.filter((el) => !removedIds.has(el.id));

  // 2. 同鍵就地改內容（位置、尺寸、id 都不動——人搬過的框保持原位）。
  for (const sk of skeletons) {
    const kept = aiByKey.get(sk.semanticKey);
    if (kept && !removedIds.has(kept.id)) next = updateLabelInPlace(next, kept, sk.label);
  }

  // 3. 新鍵元素加入：排版錨點放在既有 AI 元素的下緣之下，避免壓到人排的版面。
  //    這批「新登場」的元素獨立回傳（added），讓分批上畫只讓新元素分批、其餘一次到位。
  const newSkeletons = skeletons.filter((sk) => !aiByKey.has(sk.semanticKey));
  if (newSkeletons.length === 0) return { base: next, added: [] };

  let maxBottom = 0;
  for (const el of next) {
    if (canonicalAiMetaOf(el)?.frameTag === frameTag) maxBottom = Math.max(maxBottom, el.y + el.height);
  }
  const resolveKeyToId = (key: string): string | undefined => aiByKey.get(key)?.id;
  const converted = convertBatch(newSkeletons, convert, {
    originY: maxBottom > 0 ? maxBottom + 100 : 80,
    resolveKeyToId,
  });
  return { base: next, added: converted };
}

/**
 * 兩軌套用的純核心（一次到位形）。行為與計畫形完全一致：底座接上新元素。
 */
export function applySkeletonToElements(
  existing: readonly ExcalidrawElementLike[],
  skeletons: readonly SkeletonElement[],
  mode: ApplyMode,
  convert: ConvertFn,
): ExcalidrawElementLike[] {
  const { base, added } = planSkeletonApplication(existing, skeletons, mode, convert);
  return [...base, ...added];
}
