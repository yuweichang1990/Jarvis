// D1 引擎串流真取消——ApiClient 側的中止語意（TDD 先紅後綠）。
//
// 白話：這層是「真的去掐斷網路請求」的地方。四件事：
//   (a) 呼叫端給的 AbortSignal 要原封不動交給官方 SDK 的 per-request 選項——
//       SDK 拿到同一顆 signal，abort 一按，對 api.anthropic.com 的 SSE 連線就真的斷；
//   (b) 中止之後這條事件流安靜收尾：不再吐任何事件（包含 usage／done）；
//   (c) 已收到的 token 照實入帳（對照 T-14 的 finally 入帳防呆）——BYOK 之下
//       已送出的輸入 token 就是已花掉的錢，中止不能讓帳本漏記；
//   (d) 中止不是 API 失敗：不吐 error 事件（那是使用者的意圖，不是故障）。
import { describe, expect, it } from "vitest";

import { createApiClient } from "../src/api-client";
import type { RawStreamEvent, StreamEvent, StreamRequest } from "../src/api-client";

/** 動態組出的假金鑰前綴（等價於官方金鑰前綴，但不構成字面量）。 */
const FAKE_KEY = ["sk", "ant"].join("-") + "-test-not-a-real-key";

function baseRequest(overrides: Partial<StreamRequest> = {}): StreamRequest {
  return {
    tier: "flagship",
    system: [{ text: "固定前綴", cache: true }],
    messages: [{ role: "user", content: "我想做一個記帳 App" }],
    tools: [],
    maxTokens: 2048,
    ...overrides,
  };
}

/** 模擬官方 SDK 中止時丟出的錯誤（APIUserAbortError 的最小形狀）。 */
function abortError(): Error {
  const err = new Error("Request was aborted.");
  err.name = "APIUserAbortError";
  return err;
}

interface CreateCall {
  params: Record<string, unknown>;
  options?: { signal?: AbortSignal };
}

/** 可記錄 (params, options) 的假 SDK 工廠；事件逐一吐出，永不自己結束（收不完的長流）。 */
function makeAbortableSdk(events: RawStreamEvent[], opts: { endless?: boolean } = {}) {
  const createCalls: CreateCall[] = [];
  const factory = (_apiKey: string) => ({
    messages: {
      create: async (params: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
        createCalls.push({ params, options });
        return (async function* () {
          for (const e of events) yield e;
          if (opts.endless) {
            // 模擬 SSE 連線還開著：中止語意不能靠「上游自己吐完」矇混過關
            while (true) {
              await new Promise((resolve) => setTimeout(resolve, 5));
              yield {
                type: "content_block_delta",
                index: 0,
                delta: { type: "text_delta", text: "還在燒 token" },
              } as RawStreamEvent;
            }
          }
        })();
      },
    },
  });
  return { factory, createCalls };
}

describe("streamMessage 真取消（AbortSignal 直達 SDK）", () => {
  it("(a) 呼叫端的 signal 原封不動交給 SDK 的 per-request 選項（同一顆物件）", async () => {
    const controller = new AbortController();
    const mock = makeAbortableSdk([
      { type: "message_start", message: { usage: { input_tokens: 10 } } },
      { type: "message_stop" },
    ]);
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    for await (const _ of client.streamMessage(baseRequest({ signal: controller.signal }))) {
      // 只求跑完
    }
    expect(mock.createCalls[0].options?.signal).toBe(controller.signal);
    controller.abort();
    expect(mock.createCalls[0].options?.signal?.aborted).toBe(true); // SDK 手上那顆真的會響
  });

  it("(b)(d) 串流中喊停：安靜收尾——中止後不再吐任何事件，也不吐 error／usage／done", async () => {
    const controller = new AbortController();
    const mock = makeAbortableSdk(
      [
        { type: "message_start", message: { usage: { input_tokens: 100, cache_read_input_tokens: 40 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "第一段" } },
      ],
      { endless: true },
    );
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events: StreamEvent[] = [];
    for await (const e of client.streamMessage(baseRequest({ signal: controller.signal }))) {
      events.push(e);
      if (e.kind === "text_delta") controller.abort(); // 收到第一段字就喊停
    }
    expect(events.map((e) => e.kind)).toEqual(["text_delta"]); // 之後零事件（沒有 usage／done／error）
    expect(JSON.stringify(events)).not.toContain("還在燒 token");
  });

  it("(c) 已收 token 照實入帳：中止前收到的 message_start 用量進本場帳本", async () => {
    const controller = new AbortController();
    const mock = makeAbortableSdk(
      [
        { type: "message_start", message: { usage: { input_tokens: 100, cache_read_input_tokens: 40 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "第一段" } },
      ],
      { endless: true },
    );
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    for await (const e of client.streamMessage(baseRequest({ signal: controller.signal }))) {
      if (e.kind === "text_delta") controller.abort();
    }
    const usage = client.getSessionUsage();
    expect(usage.totalTokens).toBe(140); // 100 輸入＋40 快取讀——一毛都沒漏
    expect(usage.estimatedUSD).toBeGreaterThan(0);
  });

  it("(d) SDK 因中止而丟錯（APIUserAbortError）：不轉譯成 error 事件，安靜收尾", async () => {
    const controller = new AbortController();
    controller.abort(); // 請求發出前就已中止
    const factory = (_apiKey: string) => ({
      messages: {
        create: async () => {
          throw abortError(); // SDK 對已中止的請求直接拒絕
        },
      },
    });
    const client = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: factory });
    const events: StreamEvent[] = [];
    for await (const e of client.streamMessage(baseRequest({ signal: controller.signal }))) {
      events.push(e);
    }
    expect(events).toEqual([]); // 零事件：不是失敗，不吐 error
  });

  it("(e 前置) 中止一次不影響下一次呼叫：新請求（新 signal）照常收好收滿", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const abortFactory = (_apiKey: string) => ({
      messages: { create: async () => { throw abortError(); } },
    });
    const client1 = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: abortFactory });
    for await (const _ of client1.streamMessage(baseRequest({ signal: aborted.signal }))) {
      // 中止輪：安靜收尾
    }

    const mock = makeAbortableSdk([
      { type: "message_start", message: { usage: { input_tokens: 10 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "好" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } },
      { type: "message_stop" },
    ]);
    const client2 = createApiClient({ keyProvider: async () => FAKE_KEY, sdkFactory: mock.factory });
    const events: StreamEvent[] = [];
    const fresh = new AbortController();
    for await (const e of client2.streamMessage(baseRequest({ signal: fresh.signal }))) {
      events.push(e);
    }
    expect(events.map((e) => e.kind)).toEqual(["text_delta", "usage", "done"]);
  });
});
