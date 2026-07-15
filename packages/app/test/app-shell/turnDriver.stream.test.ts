// turnDriver 逐字串流接回（決策 2026-07-12 streaming-optimistic-display）：
//   a. 真串流：runTurn 還沒 resolve，五步進度與感知逐字已經吐到事件流（樂觀顯示）；
//   b. 對稿兩分支（reconcileReply 純函式）：定稿開頭一致 → 差額補 delta；不一致 → reply_replace；
//   c. 所有轉送文字過 maskKeys；
//   d. 引擎中途失敗：已推入的增量先清空（drain），再走既有錯誤白話咽喉；
//   e. 對話史只記定稿（絕不記改寫前的暫定串流稿）；
//   f. 消費端中途離場後，驅動器不卡死、下一輪照常可跑。
import { describe, expect, it } from "vitest";
import { describeTurnError, type EngineDeps, type EngineStreamRequest } from "jarvis-core/src/engine";
import type { ChatTurnEvent } from "../../src/ui/chatPanelTypes";
import {
  createTurnDriver,
  maskedSafePrefix,
  reconcileReply,
  INITIAL_SESSION,
  type TurnDriverOptions,
} from "../../src/app-shell/turnDriver";

const SENTENCE = "我想做全家記帳";

/** 三軸未達標的閒聊訊號（不產圖）。 */
const SIGNALS = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
};

const IDLE_USAGE = { totalTokens: 0, estimatedUSD: 0, exceeded: false };

// 假金鑰動態組字串（避開 arch 規則 c 的靜態金鑰字面量掃描）。
const leakedKey = ["sk-ant", "STREAMLEAK42"].join("-");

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
  userText = SENTENCE,
): Promise<ChatTurnEvent[]> {
  const events: ChatTurnEvent[] = [];
  for await (const event of runner({ userText })) events.push(event);
  return events;
}

describe("reconcileReply（對稿純函式）", () => {
  it("定稿＝已串流：不補任何事件", () => {
    expect(reconcileReply("你好。", "你好。")).toEqual([]);
  });

  it("定稿以已串流開頭（結尾追加交付句）：差額補成最後一段 delta", () => {
    const events = reconcileReply("你好。", "你好。\n\n我把剛剛聊的整理成一張圖，畫在右邊了。");
    expect(events).toEqual([
      { kind: "reply_delta", replyDelta: "\n\n我把剛剛聊的整理成一張圖，畫在右邊了。" },
    ]);
  });

  it("定稿不一致（紀律改寫／退保底）：整段替換", () => {
    const events = reconcileReply("誰會用？多久記一次？", "先聊聊誰會用這個帳本。");
    expect(events).toEqual([{ kind: "reply_replace", replyText: "先聊聊誰會用這個帳本。" }]);
  });

  it("整輪沒串到字（例：模型只回工具呼叫）：定稿整段補成一段 delta", () => {
    expect(reconcileReply("", "你想先解決誰的什麼問題？")).toEqual([
      { kind: "reply_delta", replyDelta: "你想先解決誰的什麼問題？" },
    ]);
  });
});

describe("maskedSafePrefix（串流遮罩推進純函式）", () => {
  it("累計串含完整金鑰：整體遮罩", () => {
    expect(maskedSafePrefix(`key: ${leakedKey} ok`)).toBe("key: [redacted-key] ok");
  });

  it("尾巴可能是金鑰開頭：先扣住不上畫（holdback）", () => {
    const partial = ["你的金鑰是 sk", "ant"].join("-"); // 動態組字避開 arch 規則 c
    expect(maskedSafePrefix(partial)).toBe("你的金鑰是 ");
    expect(maskedSafePrefix("這句話收尾是 s")).toBe("這句話收尾是 ");
  });

  it("尾巴不是金鑰開頭：全文照常放行", () => {
    expect(maskedSafePrefix("一句普通的話。")).toBe("一句普通的話。");
  });
});

describe("turnDriver 逐字串流（樂觀顯示）", () => {
  it("真串流：runTurn 未 resolve 前，步驟與逐字已吐到事件流；放行後收尾順序正確", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        yield { kind: "text_delta" as const, textDelta: "第一段，" };
        await gate; // 感知串流卡在這裡：runTurn 絕不可能已 resolve
        yield { kind: "text_delta" as const, textDelta: "第二段。" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const iterator = driver.runner({ userText: SENTENCE })[Symbol.asyncIterator]();

    // 感知串流被 gate 卡住的同時，事件流已經吐出步驟與第一段字——證明是邊跑邊吐，
    // 不是收完整輪才演（舊的緩衝式接法會在這裡永遠等不到事件而超時）。
    expect((await iterator.next()).value).toEqual({ kind: "step", step: "sanitize" });
    expect((await iterator.next()).value).toEqual({ kind: "step", step: "perceive" });
    expect((await iterator.next()).value).toEqual({ kind: "reply_delta", replyDelta: "第一段，" });

    release();
    const rest: ChatTurnEvent[] = [];
    for (let r = await iterator.next(); r.done !== true; r = await iterator.next()) {
      rest.push(r.value);
    }
    expect(rest.map((e) => e.kind)).toEqual(["reply_delta", "step", "step", "done"]);
    expect(rest[0].replyDelta).toBe("第二段。");
    expect(rest[1].step).toBe("gate");
    expect(rest[2].step).toBe("save");
    // 定稿＝已串流全文 → 對稿不補任何事件（沒有多餘 delta、沒有 reply_replace）
    expect(rest.filter((e) => e.kind === "reply_replace")).toHaveLength(0);
  });

  it("紀律改寫輪：暫定稿逐字上畫後，定稿以 reply_replace 整段替換；重寫呼叫文字零外洩", async () => {
    const violating = "誰會用？多久記一次？"; // 兩個問句 → FR-1 blocking → 觸發重寫
    const rewritten = "先聊聊誰會用這個帳本。";
    let calls = 0;
    const api: EngineDeps["api"] = {
      async *streamMessage(req: EngineStreamRequest) {
        calls += 1;
        if (calls === 1) {
          yield { kind: "text_delta" as const, textDelta: violating };
          yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
          yield { kind: "done" as const };
          return;
        }
        // 第二次呼叫＝紀律重寫（tools 為空）
        expect(req.tools).toHaveLength(0);
        yield { kind: "text_delta" as const, textDelta: rewritten };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const events = await drain(driver.runner);

    const deltas = events.filter((e) => e.kind === "reply_delta").map((e) => e.replyDelta);
    expect(deltas.join("")).toBe(violating); // 樂觀顯示：暫定稿真的上過畫
    const replaces = events.filter((e) => e.kind === "reply_replace");
    expect(replaces).toHaveLength(1);
    expect(replaces[0].replyText).toBe(rewritten); // 定稿整段替換
    expect(deltas.join("")).not.toContain(rewritten); // 重寫呼叫的字沒走 delta 外洩
    expect(events.at(-1)?.kind).toBe("done");
  });

  it("對話史只記定稿：改寫輪之後的下一輪，感知請求裡是重寫後那句、沒有暫定稿殘影", async () => {
    const violating = "誰會用？多久記一次？";
    const rewritten = "先聊聊誰會用這個帳本。";
    const requests: EngineStreamRequest[] = [];
    let calls = 0;
    const api: EngineDeps["api"] = {
      async *streamMessage(req: EngineStreamRequest) {
        requests.push(req);
        calls += 1;
        if (calls === 1) {
          yield { kind: "text_delta" as const, textDelta: violating };
          yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
          yield { kind: "done" as const };
          return;
        }
        if (calls === 2) {
          yield { kind: "text_delta" as const, textDelta: rewritten }; // 重寫呼叫
          yield { kind: "done" as const };
          return;
        }
        yield { kind: "text_delta" as const, textDelta: "好，那先從你們家開始。" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    await drain(driver.runner); // 第一輪（被改寫）
    await drain(driver.runner, "帳本要能分類"); // 第二輪

    const secondPerception = requests[2]; // 呼叫序：感知、重寫、下一輪感知
    const assistantTurns = secondPerception.messages.filter((m) => m.role === "assistant");
    expect(assistantTurns.map((m) => m.content)).toContain(rewritten);
    expect(assistantTurns.map((m) => m.content)).not.toContain(violating);
  });

  it("轉送文字一律過 maskKeys：感知增量帶金鑰樣式時，畫面事件只見遮罩", async () => {
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        yield { kind: "text_delta" as const, textDelta: `你的金鑰 ${leakedKey} 我看到了。` };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const events = await drain(driver.runner);

    expect(JSON.stringify(events)).not.toContain("STREAMLEAK42");
    const deltas = events.filter((e) => e.kind === "reply_delta").map((e) => e.replyDelta);
    expect(deltas.join("")).toContain("[redacted-key]");
    // 遮罩空間裡定稿與已串流一致 → 不需要 reply_replace
    expect(events.filter((e) => e.kind === "reply_replace")).toHaveLength(0);
  });

  it("金鑰被切在兩段 delta 之間：整串遮罩仍遮住，原文不上畫（第二道防線）", async () => {
    // 真串流常態：一把金鑰被 API 的分段切開（前半是可疑尾巴、後半是金鑰主體）。
    // 各段自己遮會兩段都比對不到——這裡驗「對累計串遮罩再吐差額」的修法。
    const part1 = ["這是你的金鑰：sk", "ant"].join("-"); // 動態組字避開 arch 規則 c
    const part2 = "-api03-AAAABBBB";
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        yield { kind: "text_delta" as const, textDelta: part1 };
        yield { kind: "text_delta" as const, textDelta: part2 };
        yield { kind: "text_delta" as const, textDelta: " 收好。" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const events = await drain(driver.runner);

    expect(JSON.stringify(events)).not.toContain("api03-AAAABBBB"); // 金鑰主體零外洩
    const deltas = events.filter((e) => e.kind === "reply_delta").map((e) => e.replyDelta);
    expect(deltas.join("")).toBe("這是你的金鑰：[redacted-key] 收好。");
    expect(events.at(-1)?.kind).toBe("done");
  });

  it("金鑰前綴本身也被切段（sk／-ant-／主體）：仍只見遮罩", async () => {
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        yield { kind: "text_delta" as const, textDelta: "金鑰 sk" };
        yield { kind: "text_delta" as const, textDelta: "-ant-" };
        yield { kind: "text_delta" as const, textDelta: "api03-ZZZZ0000" };
        yield { kind: "text_delta" as const, textDelta: " 好了。" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const events = await drain(driver.runner);

    expect(JSON.stringify(events)).not.toContain("ZZZZ0000");
    const deltas = events.filter((e) => e.kind === "reply_delta").map((e) => e.replyDelta);
    expect(deltas.join("")).toBe("金鑰 [redacted-key] 好了。");
  });

  it("引擎中途失敗：先清空已推入的增量，再走既有錯誤白話咽喉（模板原樣、無 done）", async () => {
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        yield { kind: "text_delta" as const, textDelta: "我先想想，" };
        yield { kind: "error" as const, errorMessage: "401 invalid x-api-key", errorKind: "auth" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const events = await drain(driver.runner);

    const kinds = events.map((e) => e.kind);
    expect(kinds).toEqual(["step", "step", "reply_delta", "error"]); // 增量先到、錯誤收尾、沒有 done
    expect(events[2].replyDelta).toBe("我先想想，");
    expect(events[3].errorMessage).toBe(describeTurnError("auth")); // 咽喉不重譯
    expect(events[3].errorMessage).not.toContain("401");
  });

  it("消費端中途離場：驅動器不卡死，下一輪照常可跑（不留孤兒）", async () => {
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        yield { kind: "text_delta" as const, textDelta: "第一段，" };
        yield { kind: "text_delta" as const, textDelta: "第二段。" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));

    const iterator = driver.runner({ userText: SENTENCE })[Symbol.asyncIterator]();
    await iterator.next(); // step sanitize
    await iterator.return?.(undefined as never); // 消費端提前離場（面板卸載）

    const events = await drain(driver.runner, "再來一句"); // 下一輪照常
    expect(events.at(-1)?.kind).toBe("done");
    expect(
      events.filter((e) => e.kind === "reply_delta").map((e) => e.replyDelta).join(""),
    ).toContain("第一段，第二段。");
  });

  it("消費端首段字後棄追：引擎照樣跑完並入帳——下一輪的感知請求裡該輪恰好一次、投影已前進（審查修正 2026-07-13）", async () => {
    const requests: EngineStreamRequest[] = [];
    const api: EngineDeps["api"] = {
      async *streamMessage(req: EngineStreamRequest) {
        requests.push(req);
        yield { kind: "text_delta" as const, textDelta: "第一段，" };
        yield { kind: "text_delta" as const, textDelta: "第二段。" };
        yield { kind: "tool_call" as const, toolCall: { name: "report_signals", input: SIGNALS } };
        yield { kind: "done" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));

    // 第一輪：收到第一段字就離場（面板卸載）——錢已花、卷宗已寫，這輪不能人間蒸發。
    const iterator = driver.runner({ userText: SENTENCE })[Symbol.asyncIterator]();
    for (let r = await iterator.next(); r.done !== true; r = await iterator.next()) {
      if (r.value.kind === "reply_delta") break;
    }
    await iterator.return?.(undefined as never);

    // 引擎在背景跑完後，驅動器狀態要「在下一輪開跑前」就已入帳（等到入帳為止，最多 2 秒）。
    for (let i = 0; i < 200 && driver.getState() === INITIAL_SESSION; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(driver.getState()).not.toBe(INITIAL_SESSION); // 投影已提交（不再停在開場狀態）

    // 第二輪照常消費：輪次串鏈保證第一輪入帳完才起跑。
    const events = await drain(driver.runner, "第二句");
    expect(events.at(-1)?.kind).toBe("done");

    // 下一輪的感知請求：被棄追那輪的使用者句與定稿回覆「恰好各一次」——沒有掉、也沒有重複入史。
    const second = requests[1];
    expect(second.messages.filter((m) => m.role === "user" && m.content === SENTENCE)).toHaveLength(1);
    expect(
      second.messages.filter((m) => m.role === "assistant" && m.content === "第一段，第二段。"),
    ).toHaveLength(1);
  });

  it("軟上限攔停輪維持原樣：沒有任何 step 事件，晶片事件組不變", async () => {
    const api: EngineDeps["api"] = {
      async *streamMessage() {
        throw new Error("攔停輪不得發任何模型呼叫");
      },
      getSessionUsage: () => ({ totalTokens: 2_100_000, estimatedUSD: 10.5, exceeded: true }),
    };
    const driver = createTurnDriver(baseDeps(api));
    const events = await drain(driver.runner);
    expect(events.map((e) => e.kind)).toEqual(["reply_delta", "action", "done"]);
  });
});
