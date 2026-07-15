// D1 引擎串流真取消——turnDriver 側的中止語意（TDD 先紅後綠）。
//
// 白話：面板卸載時 useChatTurns 會按下 AbortSignal；驅動器要把這顆 signal 一路
// 交給引擎（引擎再放進給 ApiPort 的請求，app 層轉交 SDK）。三件事：
//   (d) 中止不當 API 失敗：事件流裡不出現 error 事件、不冒錯誤保底話術——安靜收尾；
//   (e) 中止後可再送下一句：輪次串鏈不卡死，下一輪照常跑完；
//       且被中止那輪「沒完成」——不進對話史（下一輪的感知請求裡看不到它）。
import { describe, expect, it } from "vitest";
import type { EngineDeps, EngineStreamRequest } from "jarvis-core/src/engine";
import type { ChatTurnEvent } from "../../src/ui/chatPanelTypes";
import { createTurnDriver, type TurnDriverOptions } from "../../src/app-shell/turnDriver";

const SENTENCE = "我想做全家記帳";

const SIGNALS = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
};

const IDLE_USAGE = { totalTokens: 0, estimatedUSD: 0, exceeded: false };

/** 走得到的樁給最小合法值（同 turnDriver.stream.test.ts 的 baseDeps 手法）。 */
function baseDeps(api: EngineDeps["api"]): TurnDriverOptions {
  return {
    api,
    scene: {
      importMermaid: async () => [],
      applySkeleton: async () => ({ status: "completed" as const }),
      readScene: () => {
        throw new Error("readScene should not be called in these paths");
      },
      diffScene: () => {
        throw new Error("diffScene should not be called in these paths");
      },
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
      sceneSource: {
        artifactsFor: async () => ({ scene: {}, svg: "<svg/>" }),
      },
      catalog: [],
    },
    dossiersRoot: "dossiers",
    dossierName: "test-session",
  };
}

/**
 * 兩輪腳本的假 ApiPort：第一輪感知串到一半被 gate 卡住（給消費端時間喊停），
 * 第二輪正常收好收滿。requests 按參考記錄（驗 signal 同一顆）。
 */
function makeTwoTurnApi() {
  const requests: EngineStreamRequest[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const api: EngineDeps["api"] = {
    async *streamMessage(req: EngineStreamRequest) {
      requests.push(req);
      if (requests.length === 1) {
        yield { kind: "text_delta" as const, textDelta: "第一段，" };
        await gate; // 卡住：消費端此刻喊停
        yield { kind: "text_delta" as const, textDelta: "不該出現的第二段" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
        return;
      }
      yield { kind: "text_delta" as const, textDelta: "第二輪照常。" };
      yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
      yield { kind: "done" as const };
    },
    getSessionUsage: () => IDLE_USAGE,
  };
  return { api, requests, release: () => release() };
}

/** 跑第一輪並在收到第一段字時 abort；回傳收到的事件。 */
async function runAbortedTurn(
  driver: ReturnType<typeof createTurnDriver>,
  controller: AbortController,
  release: () => void,
): Promise<ChatTurnEvent[]> {
  const events: ChatTurnEvent[] = [];
  for await (const event of driver.runner({ userText: SENTENCE }, controller.signal)) {
    events.push(event);
    if (event.kind === "reply_delta") {
      controller.abort(); // 面板卸載＝真取消
      release(); // 放行上游——引擎此時必須自己收手，不能靠上游永遠卡住
    }
  }
  return events;
}

describe("turnDriver 真取消（AbortSignal 交給引擎）", () => {
  it("signal 端到端：面板那顆 signal 原封不動出現在 ApiPort 的請求上", async () => {
    const { api, requests, release } = makeTwoTurnApi();
    const driver = createTurnDriver(baseDeps(api));
    const controller = new AbortController();
    await runAbortedTurn(driver, controller, release);
    expect(requests[0].signal).toBe(controller.signal);
  });

  it("(d) 中止不當失敗：事件流無 error 事件、無錯誤話術，安靜收尾（也沒有 done）", async () => {
    const { api, release } = makeTwoTurnApi();
    const driver = createTurnDriver(baseDeps(api));
    const controller = new AbortController();
    const events = await runAbortedTurn(driver, controller, release);
    expect(events.map((e) => e.kind)).toEqual(["step", "step", "reply_delta"]);
    expect(events.filter((e) => e.kind === "error")).toHaveLength(0);
    expect(JSON.stringify(events)).not.toContain("沒送成"); // 錯誤保底話術一句都不出現
  });

  it("(e) 中止後可再送下一句：下一輪照常跑完，被中止那輪不進對話史", async () => {
    const { api, requests, release } = makeTwoTurnApi();
    const driver = createTurnDriver(baseDeps(api));
    const controller = new AbortController();
    await runAbortedTurn(driver, controller, release);

    const second: ChatTurnEvent[] = [];
    for await (const event of driver.runner({ userText: "第二句" })) second.push(event);
    expect(second.at(-1)?.kind).toBe("done"); // 狀態沒卡死，下一輪收好收滿

    // 被中止那輪沒完成——它的使用者句與半截回覆都不得進對話史
    const secondPerception = requests[1];
    expect(
      secondPerception.messages.filter((m) => m.role === "user" && m.content === SENTENCE),
    ).toHaveLength(0);
    expect(
      secondPerception.messages.filter((m) => m.role === "assistant" && m.content.includes("第一段")),
    ).toHaveLength(0);
  });
});
