// 分批上畫計畫（docs/decisions/2026-07-12-sceneport-async-batch-draw.md 第 3 條）。
//
// 白話：AI 的一張圖不再瞬間全部冒出來，而是「底座一次到位、新元素一批批登場」。
// 本檔是純函式：把「套用一批草稿」算成 { base, added, batches } ——
//   - base：移除與就地改字一次到位後的底座（replace 軌＝清完同圖舊 AI 元素的場景，
//     update 軌＝移除消失鍵、同鍵就地改字之後的場景）；
//   - added：新登場元素的完整陣列，順序就是一次到位輸出的順序（z-order 權威）；
//   - batches：added 按語意單位的劃分，一批＝一個單位（一個框連它的字、一條箭頭連
//     它的標籤算一批），單位順序承襲建構層：節點 → 外框 → 箭頭。
// 每一拍的場景由 cumulativeScene 算：底座＋「已亮相單位」的元素、但保持 added 原順序
// ——真轉換器把綁定文字子元素排在輸出尾端（不緊跟容器），所以用「按單位亮相、按原序
// 排列」而不是把批次直接接起來，才能同時滿足兩件事：
// 鐵律（性質測試把關，決策原文「非取捨項」）：全部批次亮相後的累積結果，必須與
// 一次到位（applySkeletonToElements）完全相等——cumulativeScene(plan, 全部) 恆等於
// [...base, ...added]，構造上成立。
import { AI_META_KEY, aiMetaOf } from "./aiMeta";
import { planSkeletonApplication, removeAiBatch } from "./applySkeleton";
import { validateSkeletonBatch } from "./buildSkeletons";
import { orderBatchesForPeak } from "./peakOrder";
import type { ImportedSkeleton } from "./importMermaid";
import type { ApplyMode, ConvertFn, ExcalidrawElementLike, SkeletonElement } from "./types";

/** applySkeleton 可吃的兩種草稿：AI 畫圖指令（skeleton），或補鍵後的 Mermaid 骨架。 */
export type ApplyBatchSource = readonly SkeletonElement[] | readonly ImportedSkeleton[];

export interface BatchPlan {
  /** 底座：一次到位上畫（含移除與就地改字）；分批期間每一拍都疊在它之上。 */
  base: ExcalidrawElementLike[];
  /** 新登場元素的完整陣列（一次到位輸出的順序，z-order 權威）。 */
  added: ExcalidrawElementLike[];
  /** added 按語意單位的劃分（元素參照與 added 共用）；每批第一個元素是單位的根。 */
  batches: ExcalidrawElementLike[][];
}

/**
 * 第 batchCount 拍的完整場景：底座＋前 batchCount 個單位的元素，保持 added 原順序。
 * batchCount 為全部批數時恆等於 [...base, ...added]＝一次到位的結果（鐵律）。
 */
export function cumulativeScene(plan: BatchPlan, batchCount: number): ExcalidrawElementLike[] {
  if (batchCount >= plan.batches.length) return [...plan.base, ...plan.added];
  const revealed = new Set<ExcalidrawElementLike>();
  for (const batch of plan.batches.slice(0, batchCount)) {
    for (const el of batch) revealed.add(el);
  }
  return [...plan.base, ...plan.added.filter((el) => revealed.has(el))];
}

/**
 * 判別草稿是否為「已轉換過的骨架」（Mermaid 補鍵路徑）：每個元素都帶 customData.jarvis
 * 標記（補鍵層在轉入當下寫入）。AI 畫圖指令（SkeletonElement）從不帶 customData。
 */
function isPreConvertedBatch(sk: ApplyBatchSource): sk is readonly ImportedSkeleton[] {
  return (
    sk.length > 0 &&
    sk.every((el) => {
      const meta = (el as { customData?: Record<string, unknown> }).customData?.[AI_META_KEY];
      return (
        typeof meta === "object" &&
        meta !== null &&
        typeof (meta as { semanticKey?: unknown }).semanticKey === "string"
      );
    })
  );
}

/**
 * 依語意單位分組：元素若以 containerId 綁在批內某個根元素上（容器的字、箭頭的標籤），
 * 就併入該根的單位，否則自成新單位的根。單位順序＝根元素在 added 裡的先後，承襲
 * 建構層的節點 → 外框 → 箭頭；子元素不論在輸出裡排多遠（真轉換器把綁定文字排在
 * 尾端），都跟著它的根一起亮相。分組後再過 orderBatchesForPeak（F2a 峰值儀式）：
 * 主軸箭頭鏈壓軸登場——只改「亮相順序」，最終場景仍由 added 原序決定（z-order 不動）。
 */
function groupBySemanticUnit(added: readonly ExcalidrawElementLike[]): ExcalidrawElementLike[][] {
  const batches: ExcalidrawElementLike[][] = [];
  const unitOfRoot = new Map<string, number>();
  for (const el of added) {
    const containerUnit =
      el.containerId !== undefined && el.containerId !== null
        ? unitOfRoot.get(el.containerId)
        : undefined;
    if (containerUnit !== undefined) {
      batches[containerUnit].push(el);
    } else {
      unitOfRoot.set(el.id, batches.length);
      batches.push([el]);
    }
  }
  return batches;
}

/**
 * Mermaid 補鍵骨架的計畫：沿用原 importMermaid 的「整批替換」語意——同 frameTag 的
 * 舊 AI 元素先清、重畫不疊影（Mermaid 只用於一張圖的首版草稿，跨輪更新一律走
 * skeleton 路徑，引擎已把關）。頂層 semanticKey 是補鍵層為通過批次驗證所加的欄位，
 * 上畫前剝掉、不殘留到場景元素。
 */
function planPreConverted(
  existing: readonly ExcalidrawElementLike[],
  tagged: readonly ImportedSkeleton[],
  convert: ConvertFn,
): BatchPlan {
  // 驗證只讀 semanticKey／type／frameKey 三欄，補鍵層已保證形狀，收窄轉型安全。
  const frameTag = validateSkeletonBatch(tagged as unknown as readonly SkeletonElement[]);
  const base = removeAiBatch(existing, frameTag);
  const stripped = tagged.map(({ semanticKey: _validationOnly, ...rest }) => rest);
  const added = convert(stripped, { regenerateIds: false });
  return { base, added, batches: orderBatchesForPeak(groupBySemanticUnit(added)) };
}

/**
 * 把一批草稿算成分批上畫計畫。純函式：不碰場景、不就地修改輸入；
 * 一次到位的等價結果＝cumulativeScene(plan, plan.batches.length)＝[...base, ...added]。
 */
export function planBatches(
  existing: readonly ExcalidrawElementLike[],
  skeletons: ApplyBatchSource,
  mode: ApplyMode,
  convert: ConvertFn,
): BatchPlan {
  if (isPreConvertedBatch(skeletons)) {
    return planPreConverted(existing, skeletons, convert);
  }
  const { base, added } = planSkeletonApplication(
    existing,
    skeletons as readonly SkeletonElement[],
    mode,
    convert,
  );
  return { base, added, batches: orderBatchesForPeak(groupBySemanticUnit(added)) };
}

/** 批次的顯示標籤（除錯與呈現用）：取單位根元素的語意鍵。 */
export function batchLabelOf(unit: readonly ExcalidrawElementLike[]): string | undefined {
  return unit.length > 0 ? aiMetaOf(unit[0])?.semanticKey : undefined;
}
