// 中斷後續畫（D8）：分批上畫被人打斷後，「讓它畫完」要能把剩下的批次補完。
//
// 白話：AI 畫到一半被打斷時，我們把「那張圖的完整計畫」連同「畫到第幾批」記下來
// （PendingResume）。之後按繼續，機制走 spec/09 ADR-12 軌一「整批替換」——先把畫布上
// 同 frame 標記的舊 AI 元素全部清掉（包括人在中斷期間搬過、改過的 AI 元素，這是規格
// 拍板行為），再把整張圖的 AI 元素重上；人畫的元素一概不碰。視覺上做了優化：已經
// 畫過的批次直接就位，只有還沒上過的批次照節奏一批批登場。
//
// planResume 是純函式；本檔另存一格模組狀態（pendingResume，比照 binding.ts 的做法）
// 給 facade（index.ts）記「現在有沒有可以續畫的圖」。
//
// 已知界線（D8 查證 A4，暫記為債）：續畫補完的是「畫布」，卷宗不會跟著回寫——
// 引擎的落盤（commitPlan）只發生在引擎輪內，續畫住在 UI 側、不經引擎輪，所以卷宗
// 會停在中斷那一拍的半張圖，直到這張圖下次再被引擎畫過（同輪落盤）才自癒。
// 要消掉這條債得動引擎的落盤時序，先記界線不動刀；白話說明見
// docs/devplan-app-v1/owner-checklist.md §G。
import { extractAiBatch, removeAiBatch } from "./applySkeleton";
import type { BatchPlan } from "./planBatches";
import type { ExcalidrawElementLike } from "./types";

/** 可續畫狀態：哪張圖（frameTag）、原本的分批計畫、整張圖已畫到第幾個語意單位。 */
export interface PendingResume {
  frameTag: string;
  plan: BatchPlan;
  drawnUnits: number;
}

/**
 * 組續畫計畫（純函式，ADR-12 軌一）：
 *   底座＝當前場景清掉同 frameTag 的 AI 元素（人畫與他圖元素原樣保留）、
 *         再接上原計畫底座裡同 frameTag 的 AI 元素（update 軌就地改過字、
 *         承襲人排位置的那些——以「計畫版本」重上，人在中斷期間的搬動不算數）；
 *   added／batches＝原計畫原樣沿用。
 * 不變式：cumulativeScene(續畫計畫, 全部批數) 的 AI 部分與未中斷的一次到位結果一致，
 * 且任何元素 id 不重複（絕不疊影）。
 */
export function planResume(
  current: readonly ExcalidrawElementLike[],
  pending: PendingResume,
): BatchPlan {
  return {
    base: [
      ...removeAiBatch(current, pending.frameTag),
      ...extractAiBatch(pending.plan.base, pending.frameTag),
    ],
    added: pending.plan.added,
    batches: pending.plan.batches,
  };
}

// ── 模組狀態（facade 專用；比照 binding.ts：不進 barrel 的內部檔） ──────────────
let pending: PendingResume | null = null;

// 可續畫狀態的訂閱者（查證 A3）：UI 靠這個回呼知道「續畫入口作廢了」。作廢的路徑
// 不一定經過 UI 自己的任何回呼——例如下一輪 ≤1 批走「一次到位」、不經呈現者——
// UI 若只靠自己那份旗標，按鈕會殘留成「按了才發現沒東西可畫」的誤導入口。
type PendingResumeWatcher = (hasPending: boolean) => void;
const watchers = new Set<PendingResumeWatcher>();

function notifyWatchers(): void {
  for (const watcher of watchers) watcher(pending !== null);
}

export function setPendingResume(next: PendingResume): void {
  pending = next;
  notifyWatchers();
}

export function getPendingResume(): PendingResume | null {
  return pending;
}

export function clearPendingResume(): void {
  if (pending === null) return; // 本來就沒有：狀態沒變，不重複打擾訂閱者
  pending = null;
  notifyWatchers();
}

/** 訂閱可續畫狀態的變化：訂閱當下先同步一次現況；回傳退訂函式。 */
export function watchPendingResume(watcher: PendingResumeWatcher): () => void {
  watchers.add(watcher);
  watcher(pending !== null);
  return () => {
    watchers.delete(watcher);
  };
}
