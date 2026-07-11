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
import { applySkeletonToElements, removeAiBatch } from "./applySkeleton";
import { diffScene } from "./diffScene";
import { SceneImportError } from "./errors";
import { exportSceneWith, type ExportDeps } from "./exportScene";
import { tagImportedSkeletons, type ImportedSkeleton } from "./importMermaid";
import { digestHasInjectionSuspect, readSceneFromElements } from "./readScene";
import type {
  ApplyMode,
  ConvertFn,
  ExcalidrawApiLike,
  ExcalidrawElementLike,
  SceneDigest,
  SkeletonElement,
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
 * 把 Mermaid 草稿（五種原生圖型）轉入畫布：解析、補語意鍵與 frame 標記、以整批
 * 替換上畫（同 catalogId 的舊 AI 元素先清掉，重畫不疊影），回傳補鍵後的骨架。
 * 解析或轉換失敗丟 SceneImportError（引擎接住走保底鏈），場景保持原樣。
 */
export async function importMermaid(
  mmd: string,
  opts: { catalogId?: string } = {},
): Promise<ImportedSkeleton[]> {
  const { api, deps } = requireBound();
  const catalogId = opts.catalogId ?? "diagram";
  // 解析與轉換都在 SceneImportError 契約之內（審查 C2）：任何一環丟例外都收斂成
  // 同一種錯誤讓引擎走保底鏈，且在 updateScene 之前發生——場景保持原樣、不留半張圖。
  let converted: ExcalidrawElementLike[];
  let tagged: ImportedSkeleton[];
  try {
    const parsed = await deps.parseMermaid(mmd);
    tagged = tagImportedSkeletons(parsed.elements, catalogId);
    converted = deps.convert(tagged, { regenerateIds: false });
  } catch (cause) {
    throw new SceneImportError(`Mermaid 草稿轉入失敗（這張圖這步沒畫成）：${String(cause)}`, { cause });
  }
  const next = [...removeAiBatch(api.getSceneElements(), catalogId), ...converted];
  api.updateScene({ elements: next });
  return tagged;
}

/** 套用 AI 的 skeleton 草稿（兩軌三模式，前置條件：已過 skeleton-draft schema 驗證）。 */
export function applySkeleton(sk: SkeletonElement[], mode: ApplyMode): void {
  const { api, deps } = requireBound();
  const next = applySkeletonToElements(api.getSceneElements(), sk, mode, deps.convert);
  api.updateScene({ elements: next });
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
export { applySkeletonToElements, removeAiBatch } from "./applySkeleton";
export { readSceneFromElements, digestHasInjectionSuspect, DIGEST_ELEMENT_THRESHOLD } from "./readScene";
export { tagImportedSkeletons } from "./importMermaid";
export { exportSceneWith } from "./exportScene";
export { AI_META_KEY, aiMetaOf, isAiElement, semanticKeyOf, frameTagOfKey, withAiMeta } from "./aiMeta";
export { buildExcalidrawSkeletons, validateSkeletonBatch, deterministicId } from "./buildSkeletons";
export type * from "./types";
