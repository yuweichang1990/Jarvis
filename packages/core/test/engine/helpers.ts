// T-15 引擎測試共用假件：ApiPort 腳本化事件流、Scene／Dossier 呼叫紀錄器、資產與引導固定樣本。

import type {
  ApiPort,
  AssetsPort,
  CatalogEntry,
  DossierPort,
  DrawOutcome,
  EngineDeps,
  EngineStreamEvent,
  EngineStreamRequest,
  GuidePort,
  Rule,
  SceneDelta,
  SceneDigest,
  SessionState,
} from "../../src/engine/types";

// ── 感知訊號與事件流樣本 ────────────────────────────────────────────────

export const LOW_SIGNAL = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.4, userFlow: 0.2, businessValue: 0.2 },
} as const;

export const HIGH_SIGNAL = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.8, userFlow: 0.8, businessValue: 0.9 },
} as const;

/** 一段正常的感知回覆：覆述加單一問句，並帶合法 report_signals。 */
export function perceptionEvents(
  signal: unknown = LOW_SIGNAL,
  reply = "聽起來是記帳的痛。你太太也會用這個 App 嗎？",
): EngineStreamEvent[] {
  return [
    { kind: "text_delta", textDelta: reply },
    { kind: "tool_call", toolCall: { name: "report_signals", input: signal } },
    { kind: "usage", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 } },
    { kind: "done" },
  ];
}

export function draftEvents(input: unknown): EngineStreamEvent[] {
  return [
    { kind: "tool_call", toolCall: { name: "emit_diagram", input } },
    { kind: "done" },
  ];
}

export const MERMAID_DRAFT = {
  format: "mermaid",
  source: "flowchart LR\n  a[想做什麼] --> b[誰會用]",
  title: "橋接圖：全家記帳 App",
} as const;

export const SKELETON_DRAFT = {
  format: "skeleton",
  elements: [
    { semanticKey: "bridge/全家共用一本帳", type: "rectangle", label: "全家共用一本帳" },
  ],
  title: "橋接圖：全家記帳 App（更新）",
  approxNote: "跨輪更新走語意鍵 upsert",
} as const;

// ── ApiPort：依呼叫順序回放事件腳本，並錄下每次請求 ─────────────────────────

export interface ScriptedApi {
  port: ApiPort;
  calls: EngineStreamRequest[];
}

export function scriptedApi(scripts: EngineStreamEvent[][], exceeded = false): ScriptedApi {
  const calls: EngineStreamRequest[] = [];
  let i = 0;
  return {
    calls,
    port: {
      streamMessage(req: EngineStreamRequest): AsyncIterable<EngineStreamEvent> {
        calls.push(structuredClone(req));
        const script = scripts[Math.min(i, scripts.length - 1)] ?? [];
        i += 1;
        return (async function* () {
          for (const e of script) yield e;
        })();
      },
      getSessionUsage: () => ({ totalTokens: 0, estimatedUSD: 0, exceeded }),
    },
  };
}

// ── ScenePort／DossierPort 呼叫紀錄器 ──────────────────────────────────────

export const DIGEST: SceneDigest = {
  nodes: [{ id: "n1", shape: "rectangle", text: "全家共用一本帳", flags: [] }],
  edges: [],
  groups: [],
  meta: { elementCount: 1, truncated: false },
};

export const DELTA: SceneDelta = {
  addedNodes: [{ id: "n2", shape: "rectangle", text: "小孩臨時要錢" }],
  removedNodeIds: [],
  textChanges: [],
  addedEdges: [],
  removedEdges: [],
};

export interface FakeScene {
  port: EngineDeps["scene"];
  importCalls: { source: string; catalogId?: string }[];
  applyCalls: { mode: string; count: number }[];
  readCount: () => number;
  failApply?: boolean;
  /** 腳本化的上畫結果（預設 completed）；設成 interrupted 可模擬人動筆讓路。 */
  nextOutcome?: DrawOutcome;
}

export function fakeScene(
  digest: SceneDigest = DIGEST,
  sceneExists?: (sceneFile: string) => boolean,
  order: string[] = [],
): FakeScene {
  const importCalls: { source: string; catalogId?: string }[] = [];
  const applyCalls: { mode: string; count: number }[] = [];
  let reads = 0;
  const self: FakeScene = {
    importCalls,
    applyCalls,
    readCount: () => reads,
    port: {
      ...(sceneExists ? { sceneExists } : {}),
      // 非同步契約：importMermaid 只解析與標記、絕不上畫。
      async importMermaid(source: string, catalogId?: string) {
        importCalls.push({ source, catalogId });
        return ["el1", "el2"];
      },
      // 分批上畫需要時間：拖到下一個 macrotask 才 settle，
      // 讓「commitPlan 必須在 settle 之後」的順序斷言真的有鑑別力。
      async applySkeleton(sk: readonly unknown[], mode): Promise<DrawOutcome> {
        if (self.failApply) throw new Error("scene apply boom");
        await new Promise((resolve) => setTimeout(resolve, 0));
        applyCalls.push({ mode, count: sk.length });
        order.push("apply_settled");
        return self.nextOutcome ?? { status: "completed" };
      },
      readScene() {
        reads += 1;
        return structuredClone(digest);
      },
      diffScene() {
        return structuredClone(DELTA);
      },
    },
  };
  return self;
}

export interface FakeDossier {
  port: DossierPort;
  commits: unknown[];
  sessions: { projection: Record<string, unknown>; snapshot?: SceneDigest }[];
  failCommit?: boolean;
}

export function fakeDossier(order: string[] = []): FakeDossier {
  const commits: unknown[] = [];
  const sessions: { projection: Record<string, unknown>; snapshot?: SceneDigest }[] = [];
  const self: FakeDossier = {
    commits,
    sessions,
    port: {
      async commitPlan(plan) {
        if (self.failCommit) throw new Error("dossier validation failed: 缺 approxNote");
        commits.push(structuredClone(plan));
        order.push("commit");
        return { written: ["intent.md", "diagrams/bridge.scene.json", "diagrams/bridge.svg"] };
      },
      async saveSession(projection, snapshot) {
        sessions.push({ projection: structuredClone(projection), snapshot });
        return { written: [".design/session.json"] };
      },
    },
  };
  return self;
}

// ── 資產與階段引導 ─────────────────────────────────────────────────────────

export const CATALOG: CatalogEntry[] = [
  { id: "bridge", name: "開場橋接圖" },
  { id: "c4-context", name: "系統脈絡圖" },
  { id: "journey", name: "使用旅程圖" },
  { id: "er", name: "資料關聯圖" },
  { id: "sequence", name: "時序圖" },
];

export const RULES: Rule[] = [
  { when: { phase: "intent_open" }, primary: "bridge", alternatives: ["journey", "er"] },
];

export const GUIDE = {
  stageId: "intent_open",
  goal: "把「想做什麼、誰會用、為什麼值得」聊清楚",
  notGoals: ["別問誘導性問題", "別談技術選型"],
  referenceQuestions: ["用你自己的話跟我說，你想做什麼？", "誰會最常用它？"],
  hardRails: ["一輪至多一個問題", "白話不丟術語"],
  fallback: "退回題庫第一條",
};

export function fakeAssets(overrides?: Partial<AssetsPort>): AssetsPort {
  return {
    rules: structuredClone(RULES),
    catalog: structuredClone(CATALOG),
    diagramGuide: async (id: string) => `【${id} 填圖規則】節點用使用者原話，每節點一短句。`,
    ...overrides,
  };
}

export const guides: GuidePort = {
  loadGuide: async () => structuredClone(GUIDE),
};

// ── 狀態樣本與 deps 組裝 ──────────────────────────────────────────────────

export function baseState(overrides?: Partial<SessionState>): SessionState {
  return {
    phase: "intent_open",
    intentCategory: "unclear",
    axisMaturity: { problemAndAudience: 0.3, userFlow: 0.1, businessValue: 0.1 },
    dossier: "dossier",
    cards: [],
    diagrams: [],
    ...overrides,
  };
}

export interface DepsBundle {
  deps: EngineDeps;
  api: ScriptedApi;
  scene: FakeScene;
  dossier: FakeDossier;
  logs: { event: string; detail: string }[];
  /** 跨假件的時序紀錄（apply_settled／commit），供「畫完才記帳」的順序斷言。 */
  order: string[];
}

export function makeDeps(scripts: EngineStreamEvent[][], opts?: {
  exceeded?: boolean;
  assets?: AssetsPort;
  sceneExists?: (sceneFile: string) => boolean;
}): DepsBundle {
  const order: string[] = [];
  const api = scriptedApi(scripts, opts?.exceeded ?? false);
  const scene = fakeScene(DIGEST, opts?.sceneExists, order);
  const dossier = fakeDossier(order);
  const logs: { event: string; detail: string }[] = [];
  return {
    api,
    scene,
    dossier,
    logs,
    order,
    deps: {
      api: api.port,
      scene: scene.port,
      dossier: dossier.port,
      assets: opts?.assets ?? fakeAssets(),
      guides,
      log: (event, detail) => logs.push({ event, detail }),
    },
  };
}

/** 把一次請求的 system 塊串成一段文字，方便斷言內容。 */
export function systemText(req: EngineStreamRequest): string {
  return req.system.map((b) => b.text).join("\n");
}
