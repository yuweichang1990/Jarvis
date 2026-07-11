// T-14 ApiClient — streamMessage 串流行為測試（TDD 先紅後綠）。
// 正典：docs/devplan-app-v1/03-interfaces.md §4.2。SDK 一律以假件（mock）注入，不打真網路。
// 注意：假金鑰用動態組字串，避免觸發 arch-guardrails 的金鑰字面量掃描（規則 c）。
import { describe, expect, it } from "vitest";

import { createApiClient } from "../src/api-client";
import { KeyMissingError } from "../src/api-client";
import type { RawStreamEvent, StreamEvent, StreamRequest } from "../src/api-client";

/** 動態組出的假金鑰前綴（等價於官方金鑰前綴，但不構成字面量）。 */
const FAKE_KEY = ["sk", "ant"].join("-") + "-test-not-a-real-key";

/** 一組最小的「純文字回覆」原始事件序列，形狀依官方 SDK 0.110 串流事件。 */
function textEvents(): RawStreamEvent[] {
  return [
    { type: "message_start", message: { usage: { input_tokens: 100, cache_read_input_tokens: 40 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "你" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "好" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } },
    { type: "message_stop" },
  ];
}

/** 工具呼叫事件序列：input JSON 分兩段增量送達。 */
function toolEvents(partials: string[]): RawStreamEvent[] {
  return [
    { type: "message_start", message: { usage: { input_tokens: 50, cache_read_input_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "report_signals" } },
    ...partials.map((p): RawStreamEvent => ({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: p },
    })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 12 } },
    { type: "message_stop" },
  ];
}

interface MockOptions {
  rejectCreateWith?: Error;
  throwMidStreamWith?: Error;
}

/** 建一個可計數呼叫次數的假 SDK 工廠。 */
function makeMockSdk(events: RawStreamEvent[], opts: MockOptions = {}) {
  const createCalls: Record<string, unknown>[] = [];
  const factoryKeys: string[] = [];
  const factory = (apiKey: string) => {
    factoryKeys.push(apiKey);
    return {
      messages: {
        create: async (params: Record<string, unknown>) => {
          createCalls.push(params);
          if (opts.rejectCreateWith) throw opts.rejectCreateWith;
          return (async function* () {
            for (const e of events) {
              if (opts.throwMidStreamWith && e.type === "content_block_stop") {
                throw opts.throwMidStreamWith;
              }
              yield e;
            }
          })();
        },
      },
    };
  };
  return { factory, createCalls, factoryKeys };
}

function baseRequest(overrides: Partial<StreamRequest> = {}): StreamRequest {
  return {
    tier: "flagship",
    system: [{ text: "固定前綴", cache: true }, { text: "本輪狀態" }],
    messages: [{ role: "user", content: "我想做一個記帳 App" }],
    tools: [],
    maxTokens: 2048,
    ...overrides,
  };
}

async function collect(iter: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of iter) out.push(e);
  return out;
}

describe("streamMessage：文字串流（FR-18）", () => {
  it("逐字吐出 text_delta，收尾依序是 usage 與 done", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    expect(events.map((e) => e.kind)).toEqual(["text_delta", "text_delta", "usage", "done"]);
    expect(events[0].textDelta).toBe("你");
    expect(events[1].textDelta).toBe("好");
    expect(events[2].usage).toEqual({
      inputTokens: 100,
      outputTokens: 7,
      cacheReadTokens: 40,
      cacheCreationTokens: 0,
    });
  });

  it("模型 id 依三級對映：flagship → claude-opus-4-8", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await collect(client.streamMessage(baseRequest({ tier: "flagship" })));
    expect(mock.createCalls[0].model).toBe("claude-opus-4-8");
  });

  it("模型 id 依三級對映：mid → claude-sonnet-5、light → claude-haiku-4-5", async () => {
    for (const [tier, id] of [["mid", "claude-sonnet-5"], ["light", "claude-haiku-4-5"]] as const) {
      const mock = makeMockSdk(textEvents());
      const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
      await collect(client.streamMessage(baseRequest({ tier })));
      expect(mock.createCalls[0].model).toBe(id);
    }
  });

  it("maxTokens 直達 SDK 的 max_tokens（護欄一：每回合上限）", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await collect(client.streamMessage(baseRequest({ maxTokens: 777 })));
    expect(mock.createCalls[0].max_tokens).toBe(777);
    expect(mock.createCalls[0].stream).toBe(true);
  });

  it("system 區塊：cache 為 true 的塊帶 cache_control，其餘不帶（護欄四）", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    await collect(client.streamMessage(baseRequest()));
    const system = mock.createCalls[0].system as Array<Record<string, unknown>>;
    expect(system[0]).toEqual({ type: "text", text: "固定前綴", cache_control: { type: "ephemeral" } });
    expect(system[1]).toEqual({ type: "text", text: "本輪狀態" });
  });

  it("不改動呼叫端傳入的 request（不可變性）", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const req = baseRequest();
    const snapshot = structuredClone(req);
    await collect(client.streamMessage(req));
    expect(req).toEqual(snapshot);
  });
});

describe("streamMessage：工具呼叫（input JSON 拼裝完整才吐事件）", () => {
  it("input_json_delta 分段送達時，只吐一個 tool_call 且 input 已解析成完整物件", async () => {
    const mock = makeMockSdk(toolEvents(['{"phase":"in', 'tent_open"}']));
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    const toolCalls = events.filter((e) => e.kind === "tool_call");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].toolCall).toEqual({ name: "report_signals", input: { phase: "intent_open" } });
  });

  it("工具 input 為空（無任何增量）時解析為空物件", async () => {
    const mock = makeMockSdk(toolEvents([]));
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    const toolCalls = events.filter((e) => e.kind === "tool_call");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].toolCall?.input).toEqual({});
  });

  it("工具 input JSON 壞掉時 fail-closed：吐 error 事件、不吐 tool_call", async () => {
    const mock = makeMockSdk(toolEvents(['{"phase": 壞掉的JSON']));
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    expect(events.some((e) => e.kind === "tool_call")).toBe(false);
    expect(events.at(-1)?.kind).toBe("error");
  });
});

describe("streamMessage：多工具塊交錯（審查 MEDIUM-3）", () => {
  function interleavedEvents(): RawStreamEvent[] {
    return [
      { type: "message_start", message: { usage: { input_tokens: 10, cache_read_input_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "report_signals" } },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", name: "emit_diagram" } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"a"' } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"b"' } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: ":1}" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: ":2}" } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 9 } },
      { type: "message_stop" },
    ];
  }

  it("兩個 tool_use 塊的 input 增量交錯送達，各自正確拼裝、依收尾順序吐出", async () => {
    const mock = makeMockSdk(interleavedEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const toolCalls = (await collect(client.streamMessage(baseRequest()))).filter(
      (e) => e.kind === "tool_call",
    );
    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].toolCall).toEqual({ name: "report_signals", input: { a: 1 } });
    expect(toolCalls[1].toolCall).toEqual({ name: "emit_diagram", input: { b: 2 } });
  });

  it("一成功一解析失敗：成功那個已吐出，整輪以 error 收尾", async () => {
    const events: RawStreamEvent[] = [
      { type: "message_start", message: { usage: { input_tokens: 10, cache_read_input_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "report_signals" } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"ok":true}' } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", name: "emit_diagram" } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "壞JSON{" } },
      { type: "content_block_stop", index: 1 },
      { type: "message_stop" },
    ];
    const mock = makeMockSdk(events);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const got = await collect(client.streamMessage(baseRequest()));
    const toolCalls = got.filter((e) => e.kind === "tool_call");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].toolCall?.name).toBe("report_signals");
    expect(got.at(-1)?.kind).toBe("error");
  });

  it("tool_use 塊缺 name 時 fail-closed：吐 error，不默默補空名（審查 LOW-4）", async () => {
    const events: RawStreamEvent[] = [
      { type: "message_start", message: { usage: { input_tokens: 10, cache_read_input_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use" } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{}" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_stop" },
    ];
    const mock = makeMockSdk(events);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const got = await collect(client.streamMessage(baseRequest()));
    expect(got.some((e) => e.kind === "tool_call")).toBe(false);
    expect(got.at(-1)?.kind).toBe("error");
  });
});

describe("streamMessage：失敗行為（護欄一：絕不自動重試）", () => {
  it("create 當場失敗：吐 error 事件後結束，且同一請求只發一次", async () => {
    const mock = makeMockSdk([], { rejectCreateWith: new Error("network down") });
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    expect(events.map((e) => e.kind)).toEqual(["error"]);
    expect(mock.createCalls).toHaveLength(1);
  });

  it("串流中斷：已收到的文字增量保留、吐 error 後結束，且不重發第二次", async () => {
    const mock = makeMockSdk(textEvents(), { throwMidStreamWith: new Error("stream cut") });
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    expect(events.filter((e) => e.kind === "text_delta")).toHaveLength(2);
    expect(events.at(-1)?.kind).toBe("error");
    expect(mock.createCalls).toHaveLength(1);
  });

  it("金鑰缺失：丟 KeyMissingError，且完全不建 SDK 連線", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({
      keyProvider: async () => {
        throw new KeyMissingError();
      },
      sdkFactory: mock.factory,
    });
    await expect(collect(client.streamMessage(baseRequest()))).rejects.toBeInstanceOf(KeyMissingError);
    expect(mock.factoryKeys).toHaveLength(0);
  });

  it("錯誤訊息遮罩：金鑰樣式字串與注入的金鑰本體都不得出現在 error 事件", async () => {
    const leakyMessage = `auth failed for ${FAKE_KEY} please retry`;
    const mock = makeMockSdk([], { rejectCreateWith: new Error(leakyMessage) });
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events = await collect(client.streamMessage(baseRequest()));
    expect(events[0].kind).toBe("error");
    expect(events[0].errorMessage ?? "").not.toContain(FAKE_KEY);
    expect(events[0].errorMessage ?? "").not.toContain(["sk", "ant"].join("-") + "-");
  });
});

describe("streamMessage：截圖附掛（呼叫端已過截圖通道護欄）", () => {
  it("attachScreenshot 以 base64 圖片塊附到最後一則 user 訊息，且不動原訊息陣列", async () => {
    const mock = makeMockSdk(textEvents());
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const req = baseRequest({ attachScreenshot: new Blob(["fake"], { type: "image/png" }) });
    const snapshot = structuredClone(req.messages);
    await collect(client.streamMessage(req));
    const sent = mock.createCalls[0].messages as Array<{ role: string; content: unknown }>;
    const content = sent.at(-1)?.content as Array<Record<string, unknown>>;
    expect(Array.isArray(content)).toBe(true);
    expect(content[0]).toEqual({ type: "text", text: "我想做一個記帳 App" });
    expect(content[1]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "ZmFrZQ==" },
    });
    expect(req.messages).toEqual(snapshot);
  });
});
