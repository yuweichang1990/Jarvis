// F3b 熟手快車道穿線測試（決策 2026-07-15 expert-fast-lane）：
//   a. ChatTurnRequest 的 forceDraw／parkedPause 確實進到 engine.runTurn 的輸入；
//   b. 不帶旗標時 runTurn 輸入不含這兩鍵（向後相容，照舊）；
//   c. 引擎 TurnResult.diagramDelivered 原樣掛到收尾的 done 事件（面板據此亮「先別畫」）。
// 手法：把 core 的 createEngine 換成記錄輸入的 spy（其餘 export 全用真值），
// 只驗接線層有沒有把旗標與交付訊號如實穿過去，不牽動真引擎五步。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineDeps, SessionState, TurnInput, TurnResult } from "jarvis-core/src/engine";
import type { ChatTurnEvent, ChatTurnRequest } from "../../src/ui/chatPanelTypes";

const { runTurnSpy } = vi.hoisted(() => ({ runTurnSpy: vi.fn() }));

vi.mock("jarvis-core/src/engine", async (importActual) => {
  const actual = await importActual<typeof import("jarvis-core/src/engine")>();
  return { ...actual, createEngine: () => ({ runTurn: runTurnSpy }) };
});

// createEngine 被換成 spy 後才 import 接線層（vi.mock 已 hoist 到檔頂，順序安全）。
import { createTurnDriver, type TurnDriverOptions } from "../../src/app-shell/turnDriver";

const IDLE_USAGE = { totalTokens: 0, estimatedUSD: 0, exceeded: false };

function baseOpts(): TurnDriverOptions {
  const api: EngineDeps["api"] = {
    // 不會被呼叫到（runTurn 已被 spy 取代），走到就如實爆。
    streamMessage: () => {
      throw new Error("streamMessage should not run: runTurn is mocked");
    },
    getSessionUsage: () => IDLE_USAGE,
  };
  return {
    api,
    scene: {
      importMermaid: async () => [],
      applySkeleton: async () => ({ status: "completed" as const }),
      readScene: () => ({ nodes: [], edges: [], groups: [], meta: { elementCount: 0, truncated: false } }),
      diffScene: () => ({ addedNodes: [], removedNodeIds: [], textChanges: [], addedEdges: [], removedEdges: [] }),
    },
    assets: { rules: [], catalog: [], diagramGuide: async () => "" },
    guides: {
      loadGuide: async () => ({
        stageId: "intent_open",
        goal: "把想法聊開",
        notGoals: [],
        referenceQuestions: ["你想先解決誰的什麼問題？"],
        hardRails: [],
        fallback: "你想先解決誰的什麼問題？",
      }),
    },
    writerDeps: {
      fs: {
        writeFile: async () => ({ uri: "" }),
        rename: async () => undefined,
        mkdir: async () => undefined,
        deleteFile: async () => undefined,
      },
      sceneSource: { artifactsFor: async () => ({ scene: {}, svg: "<svg/>" }) },
      catalog: [],
    },
    dossiersRoot: "dossiers",
    dossierName: "test-session",
  };
}

function turnResult(overrides: Partial<TurnResult> = {}): TurnResult {
  return {
    reply: "",
    signal: {
      phase: "intent_open",
      intentCategory: "unclear",
      axisMaturity: { problemAndAudience: 0, userFlow: 0, businessValue: 0 },
    },
    dossierWrites: [],
    ...overrides,
  };
}

async function drive(request: ChatTurnRequest): Promise<ChatTurnEvent[]> {
  const driver = createTurnDriver(baseOpts());
  const events: ChatTurnEvent[] = [];
  for await (const event of driver.runner(request)) events.push(event);
  return events;
}

/** spy 收到的 runTurn 第二參數（TurnInput）。 */
function lastInput(): TurnInput {
  return runTurnSpy.mock.calls.at(-1)![1] as TurnInput;
}

beforeEach(() => {
  runTurnSpy.mockReset();
  runTurnSpy.mockResolvedValue(turnResult());
});
afterEach(() => vi.clearAllMocks());

describe("turnDriver F3b 穿線（forceDraw／parkedPause／diagramDelivered）", () => {
  it("forceDraw:true 確實進 engine.runTurn 的輸入", async () => {
    await drive({ userText: "就畫", forceDraw: true });
    expect(runTurnSpy).toHaveBeenCalledTimes(1);
    expect(lastInput().forceDraw).toBe(true);
    expect(lastInput().parkedPause).toBeUndefined();
  });

  it("parkedPause:true 確實進 engine.runTurn 的輸入", async () => {
    await drive({ userText: "我們繼續聊", parkedPause: true });
    expect(lastInput().parkedPause).toBe(true);
    expect(lastInput().forceDraw).toBeUndefined();
  });

  it("不帶旗標時 runTurn 輸入不含 forceDraw／parkedPause（向後相容）", async () => {
    await drive({ userText: "我想做全家記帳" });
    const input = lastInput();
    expect("forceDraw" in input).toBe(false);
    expect("parkedPause" in input).toBe(false);
    expect(input.userText).toBe("我想做全家記帳");
  });

  it("TurnResult.diagramDelivered=true → 收尾 done 事件帶 diagramDelivered:true", async () => {
    runTurnSpy.mockResolvedValue(turnResult({ diagramDelivered: true }));
    const events = await drive({ userText: "就畫", forceDraw: true });
    const done = events.find((e) => e.kind === "done");
    expect(done?.diagramDelivered).toBe(true);
  });

  it("沒交付圖的一般輪 → done 事件不帶 diagramDelivered", async () => {
    const events = await drive({ userText: "先聊聊" });
    const done = events.find((e) => e.kind === "done");
    expect(done).toBeDefined();
    expect(done?.diagramDelivered).toBeUndefined();
  });
});
