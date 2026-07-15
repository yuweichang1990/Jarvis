// SceneBridge（T-17）：AI 與畫布之間的翻譯官——全 repo 唯一允許 import Excalidraw
// 的模組（tools/arch-guardrails 規則 b 強制；升版或換牌只改本目錄）。五介面的簽名
// 正典在 docs/devplan-app-v1/03-interfaces.md §4.1；套用機制分兩軌的權威定義在
// spec/09 的 ADR-12 條目。本檔是 facade：綁定 CanvasHost 交出的 excalidrawAPI
// 控制柄，把純核心（applySkeleton.ts、readScene.ts、diffScene.ts）接上真場景。
//
// no-bypass 收口點（不變式 9）：場景元素文字唯一的清洗入口就是本檔 readScene 對
// core sanitize 的呼叫——injection_suspect 旗標同時是截圖通道護欄的判定依據。
// 注意：這裡刻意用「/sanitize」結尾的子路徑匯入，不要「清理」成主入口 "jarvis-core"——
// no-bypass 架構測試（tools/arch-guardrails/sanitizeEntries.ts）以正則比對匯入路徑
// 是否以 /sanitize 結尾來確認收口，改成主入口會讓守門靜默失效。
import { sanitize } from "jarvis-core/src/sanitize";
import { aiMetaOf } from "./aiMeta";
import { diffScene } from "./diffScene";
import { SceneApplyError, SceneImportError } from "./errors";
import { exportSceneWith, type ExportDeps } from "./exportScene";
import { tagImportedSkeletons, type ImportedSkeleton } from "./importMermaid";
import { batchLabelOf, cumulativeScene, planBatches, type ApplyBatchSource, type BatchPlan } from "./planBatches";
import { buildRevealScript, cursorGestureOfUnit, unitsCompletedAt } from "./revealScript";
import {
  clearPendingResume,
  getPendingResume,
  planResume,
  setPendingResume,
} from "./resumeDrawing";
import { digestHasInjectionSuspect, readSceneFromElements } from "./readScene";
import { sceneToViewportPoint } from "./viewport";
import type {
  ApplyMode,
  ApplyOutcome,
  ApplyPresenter,
  ConvertFn,
  ExcalidrawApiLike,
  ExcalidrawElementLike,
  SceneDigest,
  ScenePoint,
  ViewportPoint,
} from "./types";

// 綁定狀態住 binding.ts（模組內部檔，不進 barrel）：facade 與 e2e 測試道具
// （testHooks.ts）共用，測試道具因此不必污染公開介面（T-25 審查 M1）。
import { clearBinding, isBound, requireBound, setBinding, type SceneBridgeDeps } from "./binding";

export type { SceneBridgeDeps };

/** CanvasHost 掛載完成後呼叫：綁定控制柄並載入 Excalidraw 真件（唯一動態載點）。 */
export async function bindExcalidrawApi(api: ExcalidrawApiLike): Promise<void> {
  const ex = await import("@excalidraw/excalidraw");
  const mte = await import("@excalidraw/mermaid-to-excalidraw");
  setBinding(api, {
    convert: ex.convertToExcalidrawElements as unknown as ConvertFn,
    exportToSvg: ex.exportToSvg as unknown as ExportDeps["exportToSvg"],
    exportToBlob: ex.exportToBlob as unknown as ExportDeps["exportToBlob"],
    parseMermaid: (mmd) =>
      mte.parseMermaidToExcalidraw(mmd) as unknown as Promise<{ elements: readonly ImportedSkeleton[] }>,
  });
}

/** 測試注入口：控制柄與四個上游依賴都換成假件（真件形狀由合約測試鎖住）。 */
export function bindSceneBridgeForTest(api: ExcalidrawApiLike, deps: SceneBridgeDeps): void {
  setBinding(api, deps);
}

export function unbindSceneBridge(): void {
  clearBinding();
  clearPendingResume();
}

/**
 * 把 Mermaid 草稿（五種原生圖型）解析成補鍵後的骨架：解析、補語意鍵與 frame 標記，
 * **只解析不上畫**——上畫統一走 applySkeleton（單一畫圖路徑，修掉首繪被套用兩次的
 * 舊缺陷；docs/decisions/2026-07-12-sceneport-async-batch-draw.md 第 4 條）。
 * 解析失敗丟 SceneImportError（引擎接住走保底鏈），場景保持原樣。
 */
export async function importMermaid(
  mmd: string,
  opts: { catalogId?: string } = {},
): Promise<ImportedSkeleton[]> {
  const { deps } = requireBound();
  const catalogId = opts.catalogId ?? "diagram";
  try {
    const parsed = await deps.parseMermaid(mmd);
    return tagImportedSkeletons(parsed.elements, catalogId);
  } catch (cause) {
    throw new SceneImportError(`Mermaid 草稿轉入失敗（這張圖這步沒畫成）：${String(cause)}`, { cause });
  }
}

/**
 * 套用 AI 的草稿（兩軌三模式；skeleton 路徑前置條件：已過 skeleton-draft schema 驗證，
 * Mermaid 路徑吃 importMermaid 補鍵後的骨架）。可等待：resolve 代表畫圖落定。
 *
 * 分批上畫（F2 改為幀序列）：計畫先展開成演出腳本（buildRevealScript）——首繪一幀
 * 一單位（主軸箭頭鏈壓軸，F2a）；update 軌被移除的元素先淡出再移除、新單位半透明
 * 進場再落定（F2c），沒動的元素原地不動。有呈現者且不只一幀時，開場（若有）先一次
 * 上畫，其餘交給呈現者照拍子演；每幀都是完整場景，被中斷就停在最後一幀、照實保留。
 * 呈現者回報的是「幀」進度，這裡一律換回「語意單位」再對外——引擎那句「畫到第
 * X／Y 段」與續畫紀錄都以單位計，幀只是視覺拍子。
 * 沒有呈現者（或只有一幀）就一次到位、立即回 completed（行為與改版前相同）。
 *
 * fail-closed（審查 G1-1）：分批期間任何一幀上畫「拋錯」（呈現者 reject）時，先把
 * 場景整批還原到動筆前的快照、再把原始錯誤往外丟——引擎那句「這張圖這步沒畫成」
 * 才是字面為真，畫布上不留半張孤兒圖。（人動筆「中斷」是合法結果，不走還原。）
 */
export async function applySkeleton(
  sk: ApplyBatchSource,
  mode: ApplyMode,
  present?: ApplyPresenter,
): Promise<ApplyOutcome> {
  const { api, deps } = requireBound();
  const before = api.getSceneElements();
  const plan = planBatches(before, sk, mode, deps.convert);
  // 新的上畫開跑（計畫已成立）：舊的續畫狀態作廢——續畫永遠只對「最後一次被中斷的圖」。
  clearPendingResume();
  const script = buildRevealScript(before, plan, mode);
  if (present === undefined || script.steps.length <= 1) {
    api.updateScene({ elements: cumulativeScene(plan, plan.batches.length) });
    return { status: "completed" };
  }
  const preDrawSnapshot = [...before];
  try {
    if (script.opening !== null) api.updateScene({ elements: script.opening });
    const outcome = await present({
      batches: script.steps.map((step) => ({ label: step.label, cursor: step.cursor })),
      paintBatch: (_batch, index) => {
        api.updateScene({ elements: script.steps[index].elements });
      },
    });
    if (outcome.status !== "interrupted") return outcome;
    // 被人中斷：幀進度換回單位進度；有單位落定才記「可續畫狀態」（讓它畫完）。
    const drawnUnits = unitsCompletedAt(script, outcome.drawnBatches);
    rememberInterrupted(plan, drawnUnits);
    return { status: "interrupted", drawnBatches: drawnUnits, totalBatches: plan.batches.length };
  } catch (cause) {
    try {
      api.updateScene({ elements: preDrawSnapshot });
    } catch {
      // 還原本身也失敗：畫布狀態未知，仍以「原始」錯誤回報（引擎照走保底鏈），
      // 不讓還原的二次錯誤蓋掉真正的失敗原因。
    }
    throw cause;
  }
}

/**
 * 記下可續畫狀態：frameTag 從新登場元素的 AI 標記取；取不到就不記（fail-closed 不亂記）。
 * drawnUnits 是「已完整落定的語意單位數」（幀進度已在呼叫端換算）。0 個單位落定也不記
 * ——與引擎（drawCommit G1-3）「畫布上沒有這張圖、卷宗不記條目」的判定對齊：若這裡
 * 照記，續畫完成的圖在 session 裡沒有條目，下一輪引擎會走 draft 軌（不清舊）重畫
 * 同一張圖，畫布上就疊出兩份重複 id（違反 ADR-12 絕不疊影）。
 */
function rememberInterrupted(plan: BatchPlan, drawnUnits: number): void {
  if (drawnUnits <= 0) return;
  const tagged = plan.added.map((el) => aiMetaOf(el)).find((meta) => meta !== undefined);
  if (tagged === undefined) return;
  setPendingResume({ frameTag: tagged.frameTag, plan, drawnUnits: Math.min(drawnUnits, plan.batches.length) });
}

/** 現在有沒有「被中斷、可以續畫」的圖（AppShell 據此決定要不要亮「讓它畫完」）。 */
export function hasPendingResume(): boolean {
  return getPendingResume() !== null;
}

/**
 * 訂閱「可續畫狀態」的變化（查證 A3）：作廢即通知，AppShell 據此收起已作廢的
 * 續畫入口——作廢路徑（一次到位、載回場景等）不一定經過 UI 的任何回呼，
 * 只靠 UI 自己的旗標按鈕會殘留。訂閱當下先同步一次現況；回傳退訂函式。
 */
export { watchPendingResume } from "./resumeDrawing";

/**
 * 中斷後續畫（D8；機制＝spec/09 ADR-12 軌一「整批替換」）：把畫布上同 frame 的舊 AI
 * 元素整批清掉（含人在中斷期間動過的 AI 元素——規格拍板行為）、人畫元素原樣保留，
 * 再讓整張圖的 AI 元素重新到齊——已完成的批次直接就位、剩下的交給呈現者照節奏登場。
 * 又被人打斷：更新進度、回 interrupted（進度以整張圖計），之後還能再續。
 * fail-closed：沒有可續畫的圖丟 SceneApplyError；途中某拍拋錯則還原到續畫前再往外丟，
 * 續畫狀態保留（使用者可以再試一次）。
 */
export async function resumeInterruptedDrawing(present: ApplyPresenter): Promise<ApplyOutcome> {
  const { api } = requireBound();
  const pending = getPendingResume();
  if (pending === null) {
    throw new SceneApplyError("沒有可以續畫的圖——上一張已經畫完，或已被新的圖取代");
  }
  const plan = planResume(api.getSceneElements(), pending);
  const total = plan.batches.length;
  const offset = Math.min(pending.drawnUnits, total);
  const preResumeSnapshot = [...api.getSceneElements()];
  try {
    // 已完成的批次直接就位（底座＋前 offset 個單位一次上畫）。
    api.updateScene({ elements: cumulativeScene(plan, offset) });
    if (offset >= total) {
      clearPendingResume();
      return { status: "completed" };
    }
    // 續畫也帶游標手勢（F2b）：AI 動筆時游標都在場，續畫不例外。
    const byId = new Map([...plan.base, ...plan.added].map((el) => [el.id, el] as const));
    const outcome = await present({
      batches: plan.batches
        .slice(offset)
        .map((unit) => ({ label: batchLabelOf(unit), cursor: cursorGestureOfUnit(unit, byId) })),
      paintBatch: (_batch, index) => {
        api.updateScene({ elements: cumulativeScene(plan, offset + index + 1) });
      },
    });
    if (outcome.status === "interrupted") {
      const drawnUnits = Math.min(offset + Math.max(0, outcome.drawnBatches), total);
      setPendingResume({ ...pending, drawnUnits });
      return { status: "interrupted", drawnBatches: drawnUnits, totalBatches: total };
    }
    clearPendingResume();
    return outcome;
  } catch (cause) {
    try {
      api.updateScene({ elements: preResumeSnapshot });
    } catch {
      // 還原失敗不蓋原錯（同 applySkeleton 的 G1-1 處理）。
    }
    throw cause;
  }
}

/** 讀回整個場景成決定性摘要；每段元素文字先過清洗通道（no-bypass 唯一收口點）。 */
export function readScene(): SceneDigest {
  const { api } = requireBound();
  return readSceneFromElements(api.getSceneElements(), {
    sanitizeFn: (text) => sanitize(text),
  });
}

/** 場上有 injection_suspect 旗標時本輪禁用截圖通道（03-interfaces §7 保底總表）。 */
export function isScreenshotBlocked(digest: SceneDigest): boolean {
  return digestHasInjectionSuspect(digest);
}

/**
 * 幽靈游標的畫面座標出口（F2b）：把場景座標換成 overlay div 用的像素座標。
 * 換算住在本層（Excalidraw appState 的形狀是本層的內務，圈禁規則 b）；CanvasHost
 * 只拿結果渲染。游標是純裝飾層：畫布未綁定或視窗狀態不可用時回 null（游標不顯示），
 * 這是它的 fail-closed——不顯示，而不是丟錯打斷上畫。
 */
export function sceneToViewport(point: ScenePoint): ViewportPoint | null {
  if (!isBound()) return null;
  const { api } = requireBound();
  return sceneToViewportPoint(api.getAppState(), point);
}

/** 匯出可讀物（SVG 或 PNG），供卷宗落盤與分享。 */
export async function exportScene(fmt: "svg" | "png"): Promise<Blob> {
  const { api, deps } = requireBound();
  return exportSceneWith(deps)(fmt, {
    elements: api.getSceneElements(),
    appState: api.getAppState(),
    files: api.getFiles(),
  });
}

// ── 組裝層（T-25）補的兩個小出入口：仍守「唯一 Excalidraw 觸點」圈禁 ──────────
// 1. readSceneDocument：DossierWriter 的 artifactsFor 要「完整場景 JSON」落盤
//    （readScene 給的是去座標摘要，不夠）。不做清洗——它只進卷宗、不進模型。
// 2. loadSceneDocument：檔案櫃點圖載回畫布（OpenDiagramPort 的實際落點）。
// （e2e 測試道具 appendUntaggedRects 住 testHooks.ts，刻意不從本 barrel 匯出。）

/** 取完整場景元素（含座標與樣式），供落盤與匯出。 */
export function readSceneDocument(): { elements: unknown[] } {
  const { api } = requireBound();
  return { elements: [...api.getSceneElements()] };
}

/** 把一份場景 JSON 整批載回畫布（檔案櫃點圖；呼叫端已過結構驗證）。整份替換＝舊的續畫狀態作廢。 */
export function loadSceneDocument(scene: { elements: unknown[] }): void {
  const { api } = requireBound();
  api.updateScene({ elements: scene.elements as readonly ExcalidrawElementLike[] });
  clearPendingResume();
}

export { diffScene };
export { SceneApplyError, SceneBridgeNotBoundError, SceneImportError } from "./errors";
export { applySkeletonToElements, extractAiBatch, planSkeletonApplication, removeAiBatch } from "./applySkeleton";
export type { SkeletonApplyPlan } from "./applySkeleton";
export { planBatches, cumulativeScene, batchLabelOf } from "./planBatches";
export type { ApplyBatchSource, BatchPlan } from "./planBatches";
export { orderBatchesForPeak } from "./peakOrder";
export {
  FADE_IN_OPACITY,
  FADE_OUT_OPACITY_STEPS,
  buildRevealScript,
  cursorGestureOfUnit,
  unitsCompletedAt,
} from "./revealScript";
export type { RevealScript, RevealStep } from "./revealScript";
export { sceneToViewportPoint } from "./viewport";
export { readSceneFromElements, digestHasInjectionSuspect, DIGEST_ELEMENT_THRESHOLD } from "./readScene";
export { tagImportedSkeletons } from "./importMermaid";
export { exportSceneWith } from "./exportScene";
export { AI_META_KEY, aiMetaOf, isAiElement, semanticKeyOf, frameTagOfKey, withAiMeta } from "./aiMeta";
export { buildExcalidrawSkeletons, validateSkeletonBatch, deterministicId } from "./buildSkeletons";
export {
  CATEGORY_PALETTE,
  SHAPE_BY_ROLE,
  colorOf,
  entityKeyOf,
  signatureOf,
  stableHash,
} from "./entitySignature";
export type { Role, Shape, Signature } from "./entitySignature";
export {
  REGISTRY_FILE,
  REGISTRY_VERSION,
  buildRegistryEntry,
  loadRegistry,
  serializeRegistry,
} from "./entityRegistry";
export type { LoadedRegistry, RegistryEntry } from "./entityRegistry";
export type * from "./types";
