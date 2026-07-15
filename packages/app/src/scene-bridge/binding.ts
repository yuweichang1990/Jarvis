// SceneBridge 的綁定狀態（模組內部，不進 barrel）。index.ts（facade 本體）與
// testHooks.ts（e2e 測試道具）共用這份狀態——測試道具因此不必經 barrel 匯出，
// 公開介面保持乾淨（T-25 審查 M1）。
import { SceneBridgeNotBoundError } from "./errors";
import type { ExportDeps } from "./exportScene";
import type { ImportedSkeleton } from "./importMermaid";
import type { ConvertFn, ExcalidrawApiLike } from "./types";

export interface SceneBridgeDeps extends ExportDeps {
  convert: ConvertFn;
  parseMermaid: (mmd: string) => Promise<{ elements: readonly ImportedSkeleton[] }>;
}

let boundApi: ExcalidrawApiLike | null = null;
let boundDeps: SceneBridgeDeps | null = null;

export function setBinding(api: ExcalidrawApiLike, deps: SceneBridgeDeps): void {
  boundApi = api;
  boundDeps = deps;
}

export function clearBinding(): void {
  boundApi = null;
  boundDeps = null;
}

export function requireBound(): { api: ExcalidrawApiLike; deps: SceneBridgeDeps } {
  if (boundApi === null || boundDeps === null) throw new SceneBridgeNotBoundError();
  return { api: boundApi, deps: boundDeps };
}

/** 綁定與否的無擲查詢：純裝飾層（幽靈游標座標換算）用它決定「回 null」而不是丟錯。 */
export function isBound(): boolean {
  return boundApi !== null && boundDeps !== null;
}
