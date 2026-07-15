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
import type { TurnErrorKind } from "./errorCopy";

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

/**
 * 逐輪感知訊號的一筆軌跡（session.schema.json 的 turnSignal def 鏡像；D7 追加）。
 * 由技能形態每輪落盤累積，供 golden set 重放做逐輪基準比對；app 引擎不產生新筆，
 * 只在存狀態時原樣透傳（投影鍵表列了它，既有值才不會被整份重寫抹掉）。
 */
export interface TurnSignalRecord {
  turn: number;
  phase: Phase;
  axisMaturity: AxisMaturity;
  intentCategory?: IntentCategory;
}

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
  /** 逐輪訊號軌跡（D7，選填）：技能形態寫、app 引擎只透傳，見 TurnSignalRecord。 */
  turnSignals?: TurnSignalRecord[];
}

// ── runTurn 介面（§3.7） ──────────────────────────────────────────────────

/**
 * 五步進度的步名（決策 2026-07-12 streaming-optimistic-display）：
 * 引擎每跨過一步邊界就以 TurnInput.onProgress 通知一次，供進度膠囊換句。
 * 只有步名、沒有分數——膠囊「只顯示步驟，永不顯示分數」的不變式從型別就鎖死。
 */
export type TurnStep = "sanitize" | "perceive" | "gate" | "draw" | "save";

/**
 * 本輪輸入。history 是與正典的已記錄偏差：引擎不持有逐輪對話史（SessionState 無此欄），
 * 由呼叫端（ChatPanel）選擇性帶入最近幾輪，供模型延續語氣；不帶也能跑（靠卷宗節錄塊）。
 */
export interface TurnInput {
  userText: string;
  canvasChanged?: boolean;
  history?: ChatMessage[];
  /**
   * 與正典的已記錄偏差（比照 history 先例；決策 2026-07-12 streaming-optimistic-display）：
   * 五步進度回呼，選填、不接不影響主流程，主簽名（runTurn 的參數與回傳形狀）不變。
   * 軟上限攔停輪整輪不通知（引擎沒踏進任何一步）；"draw" 只在真的進產圖步才發。
   * 回呼應為同步輕量操作；引擎會隔離回呼丟出的例外（記一次 progress_hook_error
   * 後照常走完本輪，審查 G1-4），但回呼自己仍應保持不丟錯。
   */
  onProgress?: (step: TurnStep) => void;
  /**
   * 與正典的已記錄偏差（同上）：感知回覆的逐字轉送（樂觀顯示）。只有「感知呼叫」的
   * 文字增量會經過這裡——起草呼叫與紀律重寫呼叫的內部文字一個字都不外流。
   * 定稿仍以 TurnResult.reply 為準（可能被紀律改寫或退保底），對齊由呼叫端 reconcile。
   * 例外隔離同 onProgress（審查 G1-4）：丟例外會被引擎接住，不中斷本輪。
   */
  onReplyDelta?: (delta: string) => void;
  /**
   * 與正典的已記錄偏差（比照 history 先例；F3b「就畫」，決策 2026-07-15 expert-fast-lane）：
   * 使用者按「就畫」＝這一輪跳過「任一軸 <0.7 → 續問」的門檻判斷，直接以當前訊號呼叫
   * 路由器（仍是查表選圖，ADR-1 不破）。未達標的軸由引擎在落盤時標成推測
   * （fastLane.markSkippedAxes）。感知訊號驗不過時照舊 fail-closed 不畫。選填、不帶照舊。
   */
  forceDraw?: boolean;
  /**
   * 與正典的已記錄偏差（同上；F3b「先別畫」）：上一個動作是使用者把剛交付的圖先放著。
   * 為 true 時提示配方追加一句情境（fastLane.PARKED_PAUSE_LINE），讓模型自然回到續問。
   * 由呼叫端（turnDriver）在停車後的下一輪帶入一次。選填、不帶照舊。
   */
  parkedPause?: boolean;
  /**
   * 與正典的已記錄偏差（比照 history 先例；D1 真取消）：使用者喊停的訊號。選填、
   * 不傳照舊。有傳時引擎把同一顆 signal 放進每個模型呼叫的請求（app 層轉交官方 SDK
   * 的 per-request AbortSignal，真掐斷對 api.anthropic.com 的串流），並在各步邊界
   * 檢查：一旦中止就丟 TurnAbortedError 收手——那是使用者的意圖，不是 API 失敗，
   * 呼叫端不得走錯誤保底話術。收手有邊界：最後一個看哨點在起草串流結束後、上畫
   * 開始前——趕在那之前喊停，該輪不上畫、不落盤、不存狀態；一旦開始上畫（drawCommit
   * 的 paintDraft 起跑）就不再看哨，畫布是真相源，該輪照常走完落盤與存狀態。
   * 已收 token 由 ApiClient 的 finally 入帳防呆照實記帳（中止不漏帳）。
   */
  signal?: AbortSignal;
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
  /**
   * 本輪剛交付一張圖（F3b：草稿上畫且卷宗條目已落盤才算；只在 true 時出現）。
   * 呼叫端據此決定「先別畫」鍵要不要亮——只有剛交付過的圖才有「先放著」可言。
   */
  diagramDelivered?: boolean;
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
  /** 使用者喊停的訊號（D1 真取消）：選填；有帶時 app 層原封不動轉交 SDK 的 per-request signal。 */
  signal?: AbortSignal;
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
  /** 失敗分類（app 端 ApiErrorKind 的鏡像值）；沒帶時翻譯層 fail-closed 走 other。 */
  errorKind?: TurnErrorKind;
}

/** ApiClient 的注入鏡像（正典 §4.2；實作在 packages/app，測試給假件）。 */
export interface ApiPort {
  streamMessage(req: EngineStreamRequest): AsyncIterable<EngineStreamEvent>;
  getSessionUsage(): { totalTokens: number; estimatedUSD: number; exceeded: boolean };
}

/**
 * 上畫結果（docs/decisions/2026-07-12-sceneport-async-batch-draw.md）：
 * completed＝整張畫完；interrupted＝人動筆讓路，如實回報畫到第幾批。
 * 分批的每一拍都是合法場景，畫布是真相源——中斷仍照實保存當下畫布。
 */
export type DrawOutcome =
  | { status: "completed" }
  | { status: "interrupted"; drawnBatches: number; totalBatches: number };

/** SceneBridge 的注入鏡像（正典 §4.1；importMermaid 的回傳對引擎是不透明元素陣列）。 */
export interface ScenePort {
  /** 只解析與補標記（語意鍵、frame），**絕不上畫**——上畫統一走 applySkeleton（單一畫圖路徑）。 */
  importMermaid(source: string, catalogId?: string): Promise<readonly unknown[]>;
  /** 上畫（有節奏器時分批），等畫圖落定才 resolve；引擎必須等它 settle 後才寫卷宗。 */
  applySkeleton(sk: readonly unknown[], mode: "draft" | "replace" | "update"): Promise<DrawOutcome>;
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
