// T-14 ApiClient — getSessionUsage 累計與估價測試（護欄二與三，01-goals 第 6 章）。
import { describe, expect, it } from "vitest";

import { MODEL_IDS, PRICE_TABLE_USD_PER_MTOK, buildSdkOptions, createApiClient } from "../src/api-client";
import type { ModelTier, RawStreamEvent, StreamRequest } from "../src/api-client";

const FAKE_KEY = ["sk", "ant"].join("-") + "-usage-test-key";

function usageEvents(
  input: number,
  output: number,
  cacheRead: number,
  cacheCreation = 0,
): RawStreamEvent[] {
  return [
    {
      type: "message_start",
      message: {
        usage: {
          input_tokens: input,
          cache_read_input_tokens: cacheRead,
          cache_creation_input_tokens: cacheCreation,
        },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "嗯" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: output } },
    { type: "message_stop" },
  ];
}

function makeMockSdk(eventsPerCall: RawStreamEvent[][]) {
  let call = 0;
  const factory = () => ({
    messages: {
      create: async () => {
        const events = eventsPerCall[Math.min(call, eventsPerCall.length - 1)];
        call += 1;
        return (async function* () {
          for (const e of events) yield e;
        })();
      },
    },
  });
  return { factory };
}

function req(tier: StreamRequest["tier"]): StreamRequest {
  return { tier, system: [{ text: "s" }], messages: [{ role: "user", content: "hi" }], tools: [], maxTokens: 100 };
}

async function drain(iter: AsyncIterable<unknown>): Promise<void> {
  for await (const _ of iter) {
    void _;
  }
}

describe("getSessionUsage：常駐累計與估價（護欄二）", () => {
  it("初始為零、未超限", () => {
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: makeMockSdk([[]]).factory });
    expect(client.getSessionUsage()).toEqual({
      totalTokens: 0,
      estimatedUSD: 0,
      exceeded: false,
      estimationFailed: false,
    });
  });

  it("一次 flagship 呼叫後照牌價估算：in $5/M、out $25/M、cacheRead 為 in 的一折", async () => {
    const mock = makeMockSdk([usageEvents(1000, 2000, 500)]);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await drain(client.streamMessage(req("flagship")));
    const usage = client.getSessionUsage();
    expect(usage.totalTokens).toBe(3500);
    // (1000×5 + 2000×25 + 500×0.5) / 1e6 = 0.05525
    expect(usage.estimatedUSD).toBeCloseTo(0.05525, 10);
    expect(usage.exceeded).toBe(false);
  });

  it("跨呼叫、跨等級累加：light 的牌價是 in $1/M、out $5/M", async () => {
    const mock = makeMockSdk([usageEvents(1000, 2000, 0), usageEvents(10000, 4000, 0)]);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await drain(client.streamMessage(req("flagship")));
    await drain(client.streamMessage(req("light")));
    const usage = client.getSessionUsage();
    expect(usage.totalTokens).toBe(3000 + 14000);
    // flagship: (1000×5+2000×25)/1e6=0.055；light: (10000×1+4000×5)/1e6=0.03
    expect(usage.estimatedUSD).toBeCloseTo(0.085, 10);
  });

  it("超過單場軟上限時 exceeded 為 true（護欄三：先問再續由引擎執行）", async () => {
    const mock = makeMockSdk([usageEvents(1000, 2000, 0)]);
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: mock.factory,
      softLimitUSD: 0.01,
    });
    await drain(client.streamMessage(req("flagship")));
    expect(client.getSessionUsage().exceeded).toBe(true);
  });

  it("串流中斷也如實累計已產生的花費（BYOK 之下部分回應仍計費）", async () => {
    const events: RawStreamEvent[] = [
      { type: "message_start", message: { usage: { input_tokens: 800, cache_read_input_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "半" } },
    ];
    const factory = () => ({
      messages: {
        create: async () => {
          return (async function* () {
            for (const e of events) yield e;
            throw new Error("cut");
          })();
        },
      },
    });
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: factory });
    await drain(client.streamMessage(req("flagship")));
    expect(client.getSessionUsage().totalTokens).toBe(800);
  });

  it("getSessionUsage 回傳新物件，不暴露內部狀態", async () => {
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: makeMockSdk([[]]).factory });
    const a = client.getSessionUsage();
    const b = client.getSessionUsage();
    expect(a).not.toBe(b);
  });
});

describe("getSessionUsage：快取寫入計費（審查 HIGH-1）", () => {
  it("cache_creation token 一併累計進 totalTokens", async () => {
    const mock = makeMockSdk([usageEvents(1000, 500, 200, 800)]);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await drain(client.streamMessage(req("flagship")));
    expect(client.getSessionUsage().totalTokens).toBe(1000 + 500 + 200 + 800);
  });

  it("快取寫入照輸入牌價的 1.25 倍估價", async () => {
    const mock = makeMockSdk([usageEvents(1000, 0, 0, 800)]);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await drain(client.streamMessage(req("flagship")));
    // (1000×5 + 800×5×1.25) / 1e6 = 0.01
    expect(client.getSessionUsage().estimatedUSD).toBeCloseTo(0.01, 10);
  });
});

describe("牌價表與入帳防呆（審查 MEDIUM-2）", () => {
  it("三個等級對映到的模型 id 都有牌價（兩表同步的執行期防呆）", () => {
    for (const tier of Object.keys(MODEL_IDS) as ModelTier[]) {
      expect(PRICE_TABLE_USD_PER_MTOK[MODEL_IDS[tier]]).toBeDefined();
    }
  });

  it("等級非法時：吐 error 事件、getSessionUsage 不炸、估價 fail-closed 標為超限", async () => {
    const mock = makeMockSdk([usageEvents(100, 0, 0)]);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events: string[] = [];
    for await (const e of client.streamMessage(req("bogus" as StreamRequest["tier"]))) {
      events.push(e.kind);
    }
    expect(events).toEqual(["error"]);
    const usage = client.getSessionUsage();
    expect(usage.exceeded).toBe(true); // 估不出花費時寧可保守要求先問再續
    // 估價失敗的旗標單獨外露（審查修正 2026-07-13）：UI 據此不長「再花 5 美元」晶片
    // （那是永遠兌現不了的承諾），改給白話說明。
    expect(usage.estimationFailed).toBe(true);
  });
});

describe("buildSdkOptions：真 SDK 連線設定（純函式可稽核）", () => {
  it("開 dangerouslyAllowBrowser 並把 SDK 內建自動重試關成 0（護欄一）", () => {
    expect(buildSdkOptions(FAKE_KEY)).toEqual({
      apiKey: FAKE_KEY,
      dangerouslyAllowBrowser: true,
      maxRetries: 0,
    });
  });
});
