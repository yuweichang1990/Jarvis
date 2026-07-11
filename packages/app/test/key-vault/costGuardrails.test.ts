// T-20 四道費用護欄逐道驗收（01-goals 第 6 章「費用」節；介面合約 03-interfaces §4.2）。
// 全部走公開 API（createApiClient＋假 SDK），不戳內部實作。
import { describe, expect, it } from "vitest";

import { createApiClient } from "../../src/api-client";
import type { RawStreamEvent, StreamEvent, StreamRequest } from "../../src/api-client";

const FAKE_KEY = ["sk", "ant"].join("-") + "-api03-guardrail-test";

function baseRequest(overrides: Partial<StreamRequest> = {}): StreamRequest {
  return {
    tier: "flagship",
    system: [{ text: "stable prefix", cache: true }, { text: "per-turn state" }],
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    maxTokens: 77,
    ...overrides,
  };
}

function sdkEmitting(events: RawStreamEvent[]) {
  const captured: Array<Record<string, unknown>> = [];
  let createCalls = 0;
  const factory = () => ({
    messages: {
      create: async (params: Record<string, unknown>) => {
        createCalls += 1;
        captured.push(params);
        return (async function* () {
          yield* events;
        })();
      },
    },
  });
  return { factory, captured, calls: () => createCalls };
}

async function drain(iter: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of iter) out.push(e);
  return out;
}

const okStream: RawStreamEvent[] = [
  {
    type: "message_start",
    message: {
      usage: { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 800 },
    },
  },
  { type: "message_delta", usage: { output_tokens: 0 } },
];

describe("護欄一：每回合 max_tokens 上限、失敗絕不自動重試", () => {
  it("maxTokens 逐字直達 SDK 參數 max_tokens", async () => {
    const sdk = sdkEmitting(okStream);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: sdk.factory });
    await drain(client.streamMessage(baseRequest({ maxTokens: 77 })));
    expect(sdk.captured[0].max_tokens).toBe(77);
  });

  it("呼叫失敗吐 error 事件即結束，同一請求只發出一次（不自動重試）", async () => {
    let createCalls = 0;
    const failingFactory = () => ({
      messages: {
        create: async () => {
          createCalls += 1;
          throw new Error("boom");
        },
      },
    });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingFactory,
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)?.kind).toBe("error");
    expect(createCalls).toBe(1);
  });
});

describe("護欄二：常駐累計 token 與估價（含快取寫入 1.25 倍溢價）", () => {
  it("totalTokens 累計四種 token；估價把 cache_creation 以 1.25 倍輸入價入帳", async () => {
    const sdk = sdkEmitting(okStream);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: sdk.factory });
    await drain(client.streamMessage(baseRequest()));
    const usage = client.getSessionUsage();
    expect(usage.totalTokens).toBe(1800);
    // flagship 輸入牌價 5 USD/MTok：1000×5/1e6 ＋ 800×5×1.25/1e6 ＝ 0.01
    expect(usage.estimatedUSD).toBeCloseTo(0.01, 10);
  });
});

describe("護欄三：單場軟上限可設定、可查詢（先問再續由引擎與設定頁接線）", () => {
  it("超過軟上限 exceeded 為 true；setSoftLimitUSD 調高後回到 false", async () => {
    const sdk = sdkEmitting(okStream);
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: sdk.factory,
      softLimitUSD: 0.005,
    });
    await drain(client.streamMessage(baseRequest()));
    expect(client.getSessionUsage().exceeded).toBe(true);
    client.setSoftLimitUSD(1);
    expect(client.getSessionUsage().exceeded).toBe(false);
    expect(client.getSoftLimitUSD()).toBe(1);
  });

  it("setSoftLimitUSD 拒絕非正數（fail-closed，不讓護欄被設成永不觸發的 0 或負值）", async () => {
    const sdk = sdkEmitting(okStream);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: sdk.factory });
    expect(() => client.setSoftLimitUSD(0)).toThrow(RangeError);
    expect(() => client.setSoftLimitUSD(-1)).toThrow(RangeError);
  });
});

describe("護欄四：固定前綴 prompt caching 標記傳遞", () => {
  it("cache 為 true 的 system 塊帶 cache_control ephemeral，未標塊不帶", async () => {
    const sdk = sdkEmitting(okStream);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: sdk.factory });
    await drain(client.streamMessage(baseRequest()));
    const system = sdk.captured[0].system as Array<Record<string, unknown>>;
    expect(system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(system[1].cache_control).toBeUndefined();
  });
});

describe("錯誤分類（validateKey 的判定依據）：401／網路／429 三分支", () => {
  function failingWith(err: unknown) {
    return () => ({
      messages: {
        create: async () => {
          throw err;
        },
      },
    });
  }

  it("401 → errorKind auth", async () => {
    const err = Object.assign(new Error("unauthorized"), { status: 401 });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)).toMatchObject({ kind: "error", errorKind: "auth" });
  });

  it("429 帶帳務型 body（credit）→ errorKind quota（速率限流的 429 見安全複審追補測試）", async () => {
    const err = Object.assign(new Error("credit low"), {
      status: 429,
      error: { type: "error", error: { type: "insufficient_credit_error" } },
    });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)).toMatchObject({ kind: "error", errorKind: "quota" });
  });

  it("無 status 的連線失敗 → errorKind network", async () => {
    const err = Object.assign(new Error("fetch failed"), { name: "APIConnectionError" });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)).toMatchObject({ kind: "error", errorKind: "network" });
  });

  it("錯誤事件的訊息不含金鑰（塞了金鑰的錯誤被遮罩擋下）", async () => {
    const err = new Error(`bad header x-api-key: ${FAKE_KEY}`);
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    const last = events.at(-1);
    expect(last?.kind).toBe("error");
    expect(last?.errorMessage).not.toContain(FAKE_KEY);
    expect(last?.errorMessage).toContain("[redacted-key]");
  });
});

describe("安全複審追補（M2）：429 的限流與帳務分流", () => {
  function failingWith(err: unknown) {
    return () => ({
      messages: {
        create: async () => {
          throw err;
        },
      },
    });
  }

  it("429＋body type rate_limit_error → errorKind rate_limited", async () => {
    const err = Object.assign(new Error("rate limited"), {
      status: 429,
      error: { type: "error", error: { type: "rate_limit_error" } },
    });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)).toMatchObject({ kind: "error", errorKind: "rate_limited" });
  });

  it("分不出 body type 的 429 保守歸 rate_limited（誤導成本較低）", async () => {
    const err = Object.assign(new Error("rate limited"), { status: 429 });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)).toMatchObject({ kind: "error", errorKind: "rate_limited" });
  });

  it("402（帳務）維持 quota", async () => {
    const err = Object.assign(new Error("payment required"), { status: 402 });
    const client = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: failingWith(err),
    });
    const events = await drain(client.streamMessage(baseRequest()));
    expect(events.at(-1)).toMatchObject({ kind: "error", errorKind: "quota" });
  });
});

describe("安全複審追補（M1）：探針花費併入常駐總額", () => {
  it("共用 ledger 時，驗鑰探測的 token 出現在主 client 的 getSessionUsage", async () => {
    const { createUsageLedger } = await import("../../src/api-client");
    const { createDefaultProbe } = await import("../../src/key-vault");
    const ledger = createUsageLedger();
    const sdk = sdkEmitting(okStream);
    const main = createApiClient({
      keyProvider: async () => FAKE_KEY,
      sdkFactory: sdk.factory,
      ledger,
    });
    expect(main.getSessionUsage().totalTokens).toBe(0);
    const probe = createDefaultProbe({ sdkFactory: sdk.factory, ledger });
    await probe(FAKE_KEY);
    expect(main.getSessionUsage().totalTokens).toBe(1800);
  });
});
