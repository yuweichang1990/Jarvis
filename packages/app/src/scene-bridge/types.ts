// SceneBridge 共用型別（T-17）。SceneDigest／SceneDelta／SkeletonDraft 是
// assets/schemas/ 對應 schema 的編譯期鏡像（兩者不一致時以 schema 為準，
// 逐欄正典在 docs/devplan-app-v1/04-data.md §3.4、§3.5）。

/** 場景摘要節點：去座標與樣式，只留結構與文字。 */
export interface SceneDigestNode {
  id: string;
  semanticKey?: string;
  shape: string;
  text?: string;
  flags?: string[];
}

export interface SceneDigestEdge {
  from: string;
  to: string;
  label?: string;
}

export interface SceneDigestGroup {
  id: string;
  label?: string;
  memberIds: string[];
}

/** AI 看畫布用的摘要（scene-digest.schema.json 的鏡像）。 */
export interface SceneDigest {
  nodes: SceneDigestNode[];
  edges: SceneDigestEdge[];
  groups: SceneDigestGroup[];
  meta: { elementCount: number; truncated: boolean };
}

/** 兩份 digest 的差：描述「人改了什麼」，是模型讀的東西。 */
export interface SceneDelta {
  addedNodes: SceneDigestNode[];
  removedNodeIds: string[];
  textChanges: { id: string; before: string; after: string }[];
  addedEdges: SceneDigestEdge[];
  removedEdges: SceneDigestEdge[];
}

/** AI 畫圖指令的元素（skeleton-draft.schema.json 的鏡像）。 */
export interface SkeletonElement {
  semanticKey: string;
  type: "rectangle" | "ellipse" | "diamond" | "arrow" | "text" | "frame";
  label?: string;
  start?: { semanticKey: string };
  end?: { semanticKey: string };
  frameKey?: string;
}

export interface LegendItem {
  symbol: string;
  meaning: string;
}

export type SkeletonDraft =
  | { format: "mermaid"; source: string; title: string; legend?: LegendItem[] }
  | { format: "skeleton"; elements: SkeletonElement[]; title: string; legend?: LegendItem[]; approxNote: string };

/** 套用機制的兩軌三模式（權威定義：spec/09 ADR-12「場景套用機制分兩軌」段）。 */
export type ApplyMode = "draft" | "replace" | "update";

/**
 * 上畫結果（core ScenePort DrawOutcome 的結構鏡像；本層不 import 引擎型別，
 * 兩者以結構相容對接）：completed＝整張畫完；interrupted＝人動筆讓路，帶進度。
 */
export type ApplyOutcome =
  | { status: "completed" }
  | { status: "interrupted"; drawnBatches: number; totalBatches: number };

/** 場景座標的一個點（畫布世界座標，跟著捲動與縮放走）。 */
export interface ScenePoint {
  x: number;
  y: number;
}

/** 畫面座標的一個點（overlay div 用的像素座標）。 */
export interface ViewportPoint {
  x: number;
  y: number;
}

/**
 * 幽靈游標的手勢（F2b，場景座標）：point＝游標移到一個定點（節點單位）；
 * segment＝連線時從起點滑到終點（箭頭單位）。point 的 from 與 to 相同。
 */
export interface CursorGesture {
  kind: "point" | "segment";
  from: ScenePoint;
  to: ScenePoint;
}

/** 呈現者看到的一拍：顯示標籤與（可選的）游標手勢；內容對節奏器不透明。 */
export interface ApplyBatchDescriptor {
  label?: string;
  cursor?: CursorGesture;
}

/** 分批上畫工作：批內容對呈現層不透明；paintBatch(_, index) 把該拍的完整場景整包上畫。 */
export interface ApplyBatchJob {
  batches: readonly ApplyBatchDescriptor[];
  paintBatch: (batch: ApplyBatchDescriptor, index: number) => void;
}

/**
 * 節奏呈現者：由組裝層注入（AppShell 接 CanvasHost 節奏器）。負責決定每批何時上畫，
 * 畫完回 completed、被人中斷回 interrupted（帶進度）；某批上畫拋錯應 reject——
 * facade 會先把場景還原到動筆前再往外丟（審查 G1-1），讓引擎走「這張圖這步沒畫成」
 * 保底鏈時，畫布上不留半張孤兒圖。
 */
export type ApplyPresenter = (job: ApplyBatchJob) => Promise<ApplyOutcome>;

/**
 * 本層讀寫會碰到的 Excalidraw 元素欄位最小集合。真實元素欄位更多，一律原樣
 * 保留通過（index signature）；四個上游 API 的實際形狀由合約測試鎖住。
 */
export interface ExcalidrawElementLike {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  groupIds?: string[];
  frameId?: string | null;
  name?: string | null;
  text?: string;
  originalText?: string;
  containerId?: string | null;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  boundElements?: { id: string; type: string }[] | null;
  customData?: Record<string, unknown>;
  [key: string]: unknown;
}

/** CanvasHost 交出的 excalidrawAPI 控制柄中，本層會用到的面。 */
export interface ExcalidrawApiLike {
  updateScene(scene: { elements: readonly ExcalidrawElementLike[] }): void;
  getSceneElements(): readonly ExcalidrawElementLike[];
  getAppState(): Record<string, unknown>;
  getFiles(): Record<string, unknown>;
}

/** convertToExcalidrawElements 的注入形狀（骨架 → 完整元素）。 */
export type ConvertFn = (
  skeletons: readonly Record<string, unknown>[],
  opts?: { regenerateIds?: boolean },
) => ExcalidrawElementLike[];

/** sanitize 的注入形狀（與 packages/core 的 sanitize 回傳一致）。 */
export type SanitizeFn = (text: string) => { text: string; flags: string[] };
