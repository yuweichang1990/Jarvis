// T-15 DialogueLoopEngine 的型別總表。
//
// 正典對照：docs/devplan-app-v1/03-interfaces.md §2（共用資料型別）與 §3.7（引擎介面）。
// Phase／IntentCategory／AxisMaturity／PerceptionSignal／CatalogEntry／Rule 已存在於
// router.ts，這裡直接引用不重複定義（避免 barrel 匯出撞名）。
// 依 §2 的長期歸宿是 packages/core/src/types.ts；因 T-18（dossier）正平行施工，
// 先收在 engine/ 範圍內，整併列為後續整理項。

import type {
  AxisMaturity,
  CatalogEntry,
  IntentCategory,
  PerceptionSignal,
  Phase,
  Rule,
} from "../router";

// ── 卷宗資料形狀（§2 鏡像；schema 是驗證權威） ──────────────────────────────
// Card 與 DiagramEntry 的唯一定義來源在 dossier/types.ts（T-18），這裡只轉用不重定義，
// 避免同名型別雙軌（套件 barrel 對兩處 export * 會撞名）。

import type { Card, DiagramEntry } from "../dossier/types";

export type { Card, DiagramEntry };

/** 場景摘要：去座標與樣式、留結構與文字（scene-digest.schema.json 為權威）。 */
export interface SceneDigest {
  nodes: { id: string; semanticKey?: string; shape: string; text?: string; flags?: string[] }[];
  edges: { from: string; to: string; label?: string }[];
  groups: { id: string; label?: string; memberIds: string[] }[];
  meta: { elementCount: number; truncated: boolean };
}

/** 場景差異：人在畫布上改了什麼的結構化描述。 */
export interface SceneDelta {
  addedNodes: SceneDigest["nodes"];
  removedNodeIds: string[];
  textChanges: { id: string; before: string; after: string }[];
  addedEdges: SceneDigest["edges"];
  removedEdges: SceneDigest["edges"];
}

/** AI 畫圖指令（emit_diagram 的入參；skeleton-draft.schema.json 為權威）。 */
export interface LegendItem {
  symbol: string;
  meaning: string;
}

export interface SkeletonElement {
  semanticKey: string;
  type: "rectangle" | "ellipse" | "diamond" | "arrow" | "text" | "frame";
  label?: string;
  start?: { semanticKey: string };
  end?: { semanticKey: string };
  frameKey?: string;
}

export type SkeletonDraft =
  | { format: "mermaid"; source: string; title: string; legend?: LegendItem[] }
  | {
      format: "skeleton";
      elements: SkeletonElement[];
      title: string;
      legend?: LegendItem[];
      approxNote: string;
    };

/** 會談狀態（session.json 的記憶體形狀）。lastSceneDigest 是 §2 的新增欄位。 */
export interface SessionState {
  phase: Phase;
  intentCategory: IntentCategory;
  axisMaturity: AxisMaturity;
  lastUserIntent?: string;
  dossier?: string;
  challengeConsent?: boolean;
  contradictions?: { description: string; resolved: boolean; axis?: keyof AxisMaturity }[];
  cards?: Card[];
  diagrams?: DiagramEntry[];
  lastSceneDigest?: SceneDigest;
  challenges?: { angle: string; severity: "low" | "medium" | "high"; answered: boolean }[];
}

// ── runTurn 介面（§3.7） ──────────────────────────────────────────────────

/**
 * 本輪輸入。history 是與正典的已記錄偏差：引擎不持有逐輪對話史（SessionState 無此欄），
 * 由呼叫端（ChatPanel）選擇性帶入最近幾輪，供模型延續語氣；不帶也能跑（靠卷宗節錄塊）。
 */
export interface TurnInput {
  userText: string;
  canvasChanged?: boolean;
  history?: ChatMessage[];
}

/**
 * 本輪結果。warnings 是與正典的已記錄偏差（比照 ApiClient 的 errorMessage 先例）：
 * 「session 存檔失敗」這類不該吞掉、又不該毀掉整輪回覆的狀況，以警告如實帶出。
 */
export interface TurnResult {
  reply: string;
  signal: PerceptionSignal;
  dossierWrites: string[];
  warnings?: string[];
}

// ── 注入介面（引擎不直接碰 Excalidraw、金鑰、網路、檔案系統） ────────────────

/** 對話訊息（官方 SDK MessageParam 的最小鏡像；core 不得 import app 或 SDK）。 */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** 系統提示塊：cache 為 true 的塊尾端是 prompt caching 邊界（§6 配方第 3 點）。 */
export interface SystemBlock {
  text: string;
  cache?: boolean;
}

/** 模型三級：flagship＝opus 主力、mid＝sonnet 廉價回合、light＝haiku 工具性呼叫。 */
export type ModelTier = "flagship" | "mid" | "light";

/** 工具定義（§5 的兩個工具照原樣傳給 ApiClient）。 */
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface EngineStreamRequest {
  tier: ModelTier;
  system: SystemBlock[];
  messages: ChatMessage[];
  tools: ToolDefinition[];
  maxTokens: number;
}

export interface EngineStreamEvent {
  kind: "text_delta" | "tool_call" | "usage" | "done" | "error";
  textDelta?: string;
  toolCall?: { name: string; input: unknown };
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
  };
  errorMessage?: string;
}

/** ApiClient 的注入鏡像（正典 §4.2；實作在 packages/app，測試給假件）。 */
export interface ApiPort {
  streamMessage(req: EngineStreamRequest): AsyncIterable<EngineStreamEvent>;
  getSessionUsage(): { totalTokens: number; estimatedUSD: number; exceeded: boolean };
}

/** SceneBridge 的注入鏡像（正典 §4.1；importMermaid 的回傳對引擎是不透明元素陣列）。 */
export interface ScenePort {
  importMermaid(mmd: string): Promise<readonly unknown[]>;
  applySkeleton(sk: readonly unknown[], mode: "draft" | "replace" | "update"): void;
  readScene(): SceneDigest;
  diffScene(prev: SceneDigest, curr: SceneDigest): SceneDelta;
  /**
   * 選填的防禦性查詢：卷宗條目指的場景檔還在不在。有提供時，引擎在跨輪更新前檢查，
   * 檔案不在就改走 draft 軌重畫；未提供則信任卷宗條目（信任邊界：session 與場景檔
   * 同屬卷宗，一致性由 DossierWriter 兩階段落盤保證）。
   */
  sceneExists?(sceneFile: string): boolean;
}

/** 本輪要落盤的東西（DossierWritePlan 的引擎側最小形狀；完整正典在 §3.8，T-18 施工中）。 */
export interface EngineDossierPlan {
  cards?: Card[];
  diagrams?: DiagramEntry[];
  session: SessionState;
}

/**
 * DossierWriter 的注入介面。commitPlan 落盤成功回傳寫入路徑清單；驗證失敗丟例外
 * （引擎接住走「這步沒記成」保底）。saveSession 是每輪第五步的存狀態通道：
 * schemaProjection 是已通過 session schema 驗證的投影，sceneDigestSnapshot 因 schema
 * 尚無對應欄位而分開遞交（缺口已回報，見 index.ts 檔頭註記）。
 */
export interface DossierPort {
  commitPlan(plan: EngineDossierPlan): Promise<{ written: string[] }>;
  saveSession(
    schemaProjection: Record<string, unknown>,
    sceneDigestSnapshot?: SceneDigest,
  ): Promise<{ written: string[] }>;
}

/** 資料資產供應：規則表、圖目錄與單張圖的 diagram-guide 內文。 */
export interface AssetsPort {
  rules: Rule[];
  catalog: CatalogEntry[];
  diagramGuide(catalogId: string): Promise<string>;
}

/** StageGuide 載入介面（core 的 loadGuide 走檔案系統，app 打包後換來源，故走注入）。 */
export interface GuidePort {
  loadGuide(stageId: Phase): Promise<{
    stageId: string;
    goal: string;
    notGoals: string[];
    referenceQuestions: string[];
    hardRails: string[];
    fallback: string;
  }>;
}

/** 引擎組態。上限值是費用護欄一的每回合 max_tokens（對話輪與起草輪各自定值）。 */
export interface EngineConfig {
  dialogueMaxTokens: number;
  draftMaxTokens: number;
  dialogueTier: ModelTier;
  draftTier: ModelTier;
}

export interface EngineDeps {
  api: ApiPort;
  scene: ScenePort;
  dossier: DossierPort;
  assets: AssetsPort;
  guides: GuidePort;
  config?: Partial<EngineConfig>;
  /** 非攔截性違規與保底事件的紀錄通道（驗收抽查用）；不給就靜默。 */
  log?: (event: string, detail: string) => void;
}

export interface Engine {
  runTurn(state: SessionState, input: TurnInput): Promise<TurnResult>;
}

// 供測試與呼叫端引用的常數：三軸產圖門檻（FR-8）。
export const MATURITY_GATE = 0.7;

export type { AxisMaturity, CatalogEntry, IntentCategory, PerceptionSignal, Phase, Rule };
