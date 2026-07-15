// D1 引擎串流真取消（AbortSignal 端到端）——core 側的中止語意。
//
// 白話：使用者喊停（面板卸載觸發 AbortSignal）時，引擎要「真的收手」：
//   1. 呼叫端傳進來的那顆 signal，要原封不動放進給 ApiPort 的請求裡（往下傳到 SDK）；
//   2. 中止之後，上游串流一個事件都不再被拉進引擎（零事件流入）；
//   3. 中止不是 API 失敗——不走錯誤白話模板（EngineTurnError），丟的是 TurnAbortedError；
//   4. 趕在上畫開始前中止的輪不存狀態、不再發下一個模型呼叫、不上畫不落盤（收手點
//      只到「起草串流結束後、上畫開始前」為止；一旦開始上畫，畫布是真相源，該輪
//      照常落盤——drawCommit 刻意不再看哨，本檔測的都是上畫前的喊停時點）。
// 帳務面（已收 token 照實入帳）在 app 的 ApiClient 那層驗（api-client.abort.test.ts）。
//
// 注意：這裡不用 helpers 的 scriptedApi——它會 structuredClone 請求，而 AbortSignal
// 不可 clone；改用「按參考記錄請求」的本地假件。

import { describe, expect, it } from "vitest";
import { createEngine, EngineTurnError, TurnAbortedError } from "../../src/engine/index";
import type {
  EngineDeps,
  EngineStreamEvent,
  EngineStreamRequest,
} from "../../src/engine/types";
import {
  baseState,
  fakeAssets,
  fakeDossier,
  fakeScene,
  guides,
  HIGH_SIGNAL,
  LOW_SIGNAL,
  MERMAID_DRAFT,
  perceptionEvents,
} from "./helpers";

const INPUT_TEXT = "我跟我太太兩個人都會花錢，想一起記帳。";

/** 按參考記錄請求、逐事件計數的假 ApiPort（不 clone，AbortSignal 才進得來）。 */
interface RecordingApi {
  port: EngineDeps["api"];
  requests: EngineStreamRequest[];
  /** 每次呼叫「真的被引擎拉走」的事件數（yield 執行才算）。 */
  yielded: number[];
}

function recordingApi(scripts: EngineStreamEvent[][]): RecordingApi {
  const requests: EngineStreamRequest[] = [];
  const yielded: number[] = [];
  return {
    requests,
    yielded,
    port: {
      streamMessage(req: EngineStreamRequest): AsyncIterable<EngineStreamEvent> {
        requests.push(req);
        const idx = requests.length - 1;
        yielded.push(0);
        const script = scripts[Math.min(idx, scripts.length - 1)] ?? [];
        return (async function* () {
          for (const e of script) {
            yielded[idx] += 1;
            yield e;
          }
        })();
      },
      getSessionUsage: () => ({ totalTokens: 0, estimatedUSD: 0, exceeded: false }),
    },
  };
}

interface Bundle {
  deps: EngineDeps;
  dossier: ReturnType<typeof fakeDossier>;
  scene: ReturnType<typeof fakeScene>;
  logs: { event: string; detail: string }[];
}

function makeBundle(api: EngineDeps["api"]): Bundle {
  const scene = fakeScene();
  const dossier = fakeDossier();
  const logs: { event: string; detail: string }[] = [];
  return {
    scene,
    dossier,
    logs,
    deps: {
      api,
      scene: scene.port,
      dossier: dossier.port,
      assets: fakeAssets(),
      guides,
      log: (event, detail) => logs.push({ event, detail }),
    },
  };
}

describe("runTurn 選填 AbortSignal：往下傳（不傳照舊）", () => {
  it("(a) 呼叫端的 signal 原封不動放進感知請求（同一顆物件，供 app 層轉交 SDK）", async () => {
    const controller = new AbortController();
    const api = recordingApi([perceptionEvents(LOW_SIGNAL)]);
    const b = makeBundle(api.port);
    await createEngine(b.deps).runTurn(baseState(), {
      userText: INPUT_TEXT,
      signal: controller.signal,
    });
    expect(api.requests[0].signal).toBe(controller.signal);
  });

  it("不傳 signal：請求形狀照舊，不帶 signal 鍵（向後相容）", async () => {
    const api = recordingApi([perceptionEvents(LOW_SIGNAL)]);
    const b = makeBundle(api.port);
    await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT });
    expect(api.requests[0]).not.toHaveProperty("signal");
  });
});

describe("中止語意：感知串流中喊停", () => {
  function abortMidPerception() {
    const controller = new AbortController();
    const api = recordingApi([
      [
        { kind: "text_delta", textDelta: "第一段，" },
        { kind: "text_delta", textDelta: "不該出現的第二段" },
        { kind: "tool_call", toolCall: { name: "report_signals", input: HIGH_SIGNAL } },
        { kind: "done" },
      ],
    ]);
    const b = makeBundle(api.port);
    const deltas: string[] = [];
    const turn = createEngine(b.deps).runTurn(baseState(), {
      userText: INPUT_TEXT,
      signal: controller.signal,
      onReplyDelta: (d) => {
        deltas.push(d);
        controller.abort(); // 收到第一段字就喊停
      },
    });
    return { controller, api, b, deltas, turn };
  }

  it("(b) 中止後零事件流入引擎：上游一個事件都不再被拉走、逐字外流就此打住", async () => {
    const { api, deltas, turn } = abortMidPerception();
    await expect(turn).rejects.toBeInstanceOf(TurnAbortedError);
    expect(deltas).toEqual(["第一段，"]); // 第二段沒有流出去
    expect(api.yielded[0]).toBe(1); // 中止後上游沒再被拉任何事件
  });

  it("(d) 中止不當 API 失敗：不是 EngineTurnError、不記 api_error、不觸發錯誤保底話術", async () => {
    const { b, turn } = abortMidPerception();
    let thrown: unknown;
    try {
      await turn;
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(TurnAbortedError);
    expect(thrown).not.toBeInstanceOf(EngineTurnError);
    expect(b.logs.map((l) => l.event)).not.toContain("api_error");
  });

  it("中止輪收手收乾淨：不發下一個呼叫、不存狀態（下一輪從上次存好的地方接續）", async () => {
    const { api, b, turn } = abortMidPerception();
    await expect(turn).rejects.toBeInstanceOf(TurnAbortedError);
    expect(api.requests).toHaveLength(1); // 沒有起草呼叫
    expect(b.dossier.sessions).toHaveLength(0); // 本輪未存狀態
    expect(b.dossier.commits).toHaveLength(0);
  });
});

describe("中止語意：其他喊停時點", () => {
  it("進門就已中止：一個模型呼叫都不發，直接 TurnAbortedError", async () => {
    const controller = new AbortController();
    controller.abort();
    const api = recordingApi([perceptionEvents(LOW_SIGNAL)]);
    const b = makeBundle(api.port);
    await expect(
      createEngine(b.deps).runTurn(baseState(), {
        userText: INPUT_TEXT,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(TurnAbortedError);
    expect(api.requests).toHaveLength(0);
  });

  it("起草串流中喊停：草稿事件不再進引擎、不上畫、不落盤", async () => {
    const controller = new AbortController();
    const requests: EngineStreamRequest[] = [];
    const api: EngineDeps["api"] = {
      streamMessage(req: EngineStreamRequest): AsyncIterable<EngineStreamEvent> {
        requests.push(req);
        if (requests.length === 1) {
          return (async function* () {
            for (const e of perceptionEvents(HIGH_SIGNAL)) yield e;
          })();
        }
        return (async function* () {
          yield { kind: "text_delta", textDelta: "（內部草稿起手）" } as EngineStreamEvent;
          controller.abort(); // 草稿串到一半使用者喊停
          yield {
            kind: "tool_call",
            toolCall: { name: "emit_diagram", input: MERMAID_DRAFT },
          } as EngineStreamEvent;
          yield { kind: "done" } as EngineStreamEvent;
        })();
      },
      getSessionUsage: () => ({ totalTokens: 0, estimatedUSD: 0, exceeded: false }),
    };
    const b = makeBundle(api);
    await expect(
      createEngine(b.deps).runTurn(baseState(), {
        userText: INPUT_TEXT,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(TurnAbortedError);
    expect(requests[1].signal).toBe(controller.signal); // 起草請求也帶同一顆 signal
    expect(b.scene.applyCalls).toHaveLength(0); // 沒上畫
    expect(b.dossier.commits).toHaveLength(0); // 沒落盤
    expect(b.dossier.sessions).toHaveLength(0); // 沒存狀態
  });
});
