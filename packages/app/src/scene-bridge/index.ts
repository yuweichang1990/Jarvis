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
import { diffScene } from "./diffScene";
import { SceneImportError } from "./errors";
import { exportSceneWith, type ExportDeps } from "./exportScene";
import { tagImportedSkeletons, type ImportedSkeleton } from "./importMermaid";
import { batchLabelOf, cumulativeScene, planBatches, type ApplyBatchSource } from "./planBatches";
import { digestHasInjectionSuspect, readSceneFromElements } from "./readScene";
import type {
  ApplyMode,
  ApplyOutcome,
  ApplyPresenter,
  ConvertFn,
  ExcalidrawApiLike,
  ExcalidrawElementLike,
  SceneDigest,
} from "./types";

// 綁定狀態住 binding.ts（模組內部檔，不進 barrel）：facade 與 e2e 測試道具
// （testHooks.ts）共用，測試道具因此不必污染公開介面（T-25 審查 M1）。
import { clearBinding, requireBound, setBinding, type SceneBridgeDeps } from "./binding";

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
 * 分批上畫：有呈現者（present）且不只一批時，先把底座一次上畫（移除與就地改字
 * 立即生效），再把批次計畫交給呈現者演出——每批上畫「底座＋累積前綴」，所以每一拍
 * 都是合法場景；畫完或被人中斷由呈現者回報（中斷時場景就停在最後一拍，照實保留）。
 * 沒有呈現者（或只有一批）就一次到位、立即回 completed（行為與改版前相同）。
 *
 * fail-closed（審查 G1-1）：分批期間任何一批上畫「拋錯」（呈現者 reject）時，先把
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
  if (present === undefined || plan.batches.length <= 1) {
    api.updateScene({ elements: cumulativeScene(plan, plan.batches.length) });
    return { status: "completed" };
  }
  const preDrawSnapshot = [...before];
  try {
    api.updateScene({ elements: plan.base });
    return await present({
      batches: plan.batches.map((unit) => ({ label: batchLabelOf(unit) })),
      paintBatch: (_batch, index) => {
        api.updateScene({ elements: cumulativeScene(plan, index + 1) });
      },
    });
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

/** 把一份場景 JSON 整批載回畫布（檔案櫃點圖；呼叫端已過結構驗證）。 */
export function loadSceneDocument(scene: { elements: unknown[] }): void {
  const { api } = requireBound();
  api.updateScene({ elements: scene.elements as readonly ExcalidrawElementLike[] });
}

export { diffScene };
export { SceneApplyError, SceneBridgeNotBoundError, SceneImportError } from "./errors";
export { applySkeletonToElements, planSkeletonApplication, removeAiBatch } from "./applySkeleton";
export type { SkeletonApplyPlan } from "./applySkeleton";
export { planBatches, cumulativeScene, batchLabelOf } from "./planBatches";
export type { ApplyBatchSource, BatchPlan } from "./planBatches";
export { readSceneFromElements, digestHasInjectionSuspect, DIGEST_ELEMENT_THRESHOLD } from "./readScene";
export { tagImportedSkeletons } from "./importMermaid";
export { exportSceneWith } from "./exportScene";
export { AI_META_KEY, aiMetaOf, isAiElement, semanticKeyOf, frameTagOfKey, withAiMeta } from "./aiMeta";
export { buildExcalidrawSkeletons, validateSkeletonBatch, deterministicId } from "./buildSkeletons";
export type * from "./types";
