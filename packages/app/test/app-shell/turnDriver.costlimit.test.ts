// turnDriver 費用超限攔停輪（決策 2026-07-12 cost-chip-parameters）：
//   a. 引擎的 soft_limit_exceeded 前綴警告是機器合約，不給人看——事件流改吐
//      「再花約 5 美元繼續」晶片（action 事件），白話詢問句照常通過；
//   b. 被擋那句話不進對話史：等調高上限後原句續送成功，同一句話在史裡恰好出現一次；
//   c. 攔停輪引擎沒發任何模型呼叫（護欄三本義）。
import { describe, expect, it } from "vitest";
import { SOFT_LIMIT_WARNING_PREFIX, type EngineDeps, type EngineStreamRequest } from "jarvis-core/src/engine";
import { CHAT_COPY } from "../../src/ui/chatPanelTypes";
import type { ChatTurnEvent } from "../../src/ui/chatPanelTypes";
import {
  createTurnDriver,
  planSoftLimitEvents,
  type TurnDriverOptions,
} from "../../src/app-shell/turnDriver";

const SENTENCE = "我想做全家記帳";
const REPLY = "你太太也會用這個 App 嗎？";

/** 三軸未達標的閒聊訊號（不產圖）。 */
const SIGNALS = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
};

/** 可控假 ApiPort：exceeded 可切換，streamMessage 記下每次請求並回最小合法感知回應。 */
function fakeApi(initialExceeded: boolean): {
  api: EngineDeps["api"];
  requests: EngineStreamRequest[];
  setExceeded(value: boolean): void;
} {
  let exceeded = initialExceeded;
  const requests: EngineStreamRequest[] = [];
  return {
    api: {
      async *streamMessage(req) {
        requests.push(req);
        yield { kind: "tool_call", toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "text_delta", textDelta: REPLY };
        yield { kind: "done" };
      },
      getSessionUsage: () => ({ totalTokens: 2_100_000, estimatedUSD: 10.5, exceeded }),
    },
    requests,
    setExceeded: (value) => {
      exceeded = value;
    },
  };
}

/** 走得到的樁給最小合法值（同 turnDriver.test.ts 的 baseDeps 手法）。 */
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

async function drain(
  runner: ReturnType<typeof createTurnDriver>["runner"],
  userText: string,
): Promise<ChatTurnEvent[]> {
  const events: ChatTurnEvent[] = [];
  for await (const event of runner({ userText })) events.push(event);
  return events;
}

describe("turnDriver 費用超限攔停輪", () => {
  it("超限：白話詢問照過、機器警告換成晶片、引擎零呼叫、原文不進事件流", async () => {
    const fake = fakeApi(true);
    const driver = createTurnDriver(baseDeps(fake.api));
    const events = await drain(driver.runner, SENTENCE);

    expect(events.map((e) => e.kind)).toEqual(["reply_delta", "action", "done"]);
    expect(events[0].replyDelta).toContain("要繼續嗎");
    expect(events[0].replyDelta).toContain("10.50"); // 引擎如實講已花金額
    expect(events[1].action).toEqual({ id: "raise-soft-limit", label: CHAT_COPY.raiseLimitChip });
    // 機器警告原文（soft_limit_exceeded 前綴）絕不出現在任何事件裡
    expect(JSON.stringify(events)).not.toContain("soft_limit_exceeded");
    // 護欄三本義：攔停輪不發任何模型呼叫
    expect(fake.requests).toHaveLength(0);
  });

  it("被擋那句話不進史：調高上限後原句續送，感知請求裡恰好出現一次", async () => {
    const fake = fakeApi(true);
    const driver = createTurnDriver(baseDeps(fake.api));

    await drain(driver.runner, SENTENCE); // 第一次：被擋（不進史）
    fake.setExceeded(false); // 模擬晶片按下、上限已調高
    const resumed = await drain(driver.runner, SENTENCE); // AppShell 原句續送

    // 續送輪是一般輪：有回覆、沒有晶片
    expect(resumed.some((e) => e.kind === "reply_delta" && e.replyDelta?.includes(REPLY))).toBe(true);
    expect(resumed.some((e) => e.kind === "action")).toBe(false);
    // 續送輪的感知請求：這句話恰好出現一次（史裡沒有被擋輪的殘影）
    const first = fake.requests[0];
    expect(first.messages.filter((m) => m.content === SENTENCE)).toHaveLength(1);
  });

  it("planSoftLimitEvents：白話詢問句與其他給人看的文字同一待遇——先過金鑰遮罩（審查修正 2026-07-13）", () => {
    // 假金鑰動態組字串（避開 arch 規則 c 的靜態金鑰字面量掃描）。
    const leakedKey = ["sk-ant", "COSTLEAK77"].join("-");
    const events = planSoftLimitEvents(`已花 ${leakedKey} 美元，要繼續嗎？`, [
      `${SOFT_LIMIT_WARNING_PREFIX}：等待使用者明確點頭才繼續呼叫模型`,
    ]);

    expect(events).not.toBeNull();
    expect(events?.[0]).toEqual({
      kind: "reply_delta",
      replyDelta: "已花 [redacted-key] 美元，要繼續嗎？",
    });
    expect(JSON.stringify(events)).not.toContain("COSTLEAK77");
  });

  it("續送成功後再聊下一句：對話史裡那句話仍恰好一次（user 泡泡不重複入史）", async () => {
    const fake = fakeApi(true);
    const driver = createTurnDriver(baseDeps(fake.api));

    await drain(driver.runner, SENTENCE); // 被擋
    fake.setExceeded(false);
    await drain(driver.runner, SENTENCE); // 續送成功（入史一次）
    await drain(driver.runner, "然後想加預算提醒"); // 下一句

    const third = fake.requests[1]; // 第二次真呼叫＝第三輪的感知請求
    const sentenceEntries = third.messages.filter((m) => m.content === SENTENCE);
    expect(sentenceEntries).toHaveLength(1);
    expect(sentenceEntries[0].role).toBe("user");
  });
});
