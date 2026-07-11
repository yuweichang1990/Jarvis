// T-27：createVoiceInput 工廠——以假 SpeechPort 驗證正典三函式（03-interfaces §4.4）：
// startListening 吐 partial 事件流、stopListening 讓流吐 final 後正常結束、isAvailable 能力偵測。
// 失敗行為：權限被拒或辨識服務失敗丟 VoiceUnavailableError（fail-closed，UI 退打字）。
import { describe, expect, it } from "vitest";
import { createVoiceInput } from "../../src/voice/createVoiceInput";
import { VoiceUnavailableError } from "../../src/voice/types";
import type { SpeechPort, SpeechSessionHandlers } from "../../src/voice/types";

/** 可操控的假語音埠：測試手動推 partial、控制權限與可用性。 */
function makeFakePort(overrides?: Partial<SpeechPort>) {
  let handlers: SpeechSessionHandlers | null = null;
  const calls = { begin: 0, end: 0 };
  const port: SpeechPort = {
    available: async () => true,
    ensurePermission: async () => true,
    begin: async (_lang, h) => {
      handlers = h;
      calls.begin += 1;
    },
    end: async () => {
      calls.end += 1;
    },
    ...overrides,
  };
  return {
    port,
    calls,
    pushText: (text: string) => handlers?.onText(text),
    failSession: (err: unknown) => handlers?.onError(err),
  };
}

async function collect(iterable: AsyncIterable<{ kind: string; text: string }>) {
  const events: Array<{ kind: string; text: string }> = [];
  for await (const e of iterable) events.push(e);
  return events;
}

describe("createVoiceInput（正典三函式）", () => {
  it("isAvailable 反映埠的能力偵測", async () => {
    const yes = createVoiceInput(makeFakePort().port);
    expect(await yes.isAvailable()).toBe(true);
    const no = createVoiceInput(makeFakePort({ available: async () => false }).port);
    expect(await no.isAvailable()).toBe(false);
  });

  it("按住期間 partial 逐字滾出，stopListening 後吐 final（取最後一段辨識稿）並正常結束", async () => {
    const fake = makeFakePort();
    const voice = createVoiceInput(fake.port);
    const stream = voice.startListening("zh-TW");
    const collected = collect(stream);

    // 等 begin 真的被呼叫（startListening 內部先過權限與可用性檢查）
    await new Promise((r) => setTimeout(r, 0));
    fake.pushText("我想做");
    fake.pushText("我想做一個記帳");
    await voice.stopListening();

    const events = await collected;
    expect(events.map((e) => e.kind)).toEqual(["partial", "partial", "final"]);
    expect(events[2]!.text).toBe("我想做一個記帳");
    expect(fake.calls.end).toBe(1);
  });

  it("權限被拒：startListening 消費時丟 VoiceUnavailableError(permission-denied)", async () => {
    const fake = makeFakePort({ ensurePermission: async () => false });
    const voice = createVoiceInput(fake.port);
    await expect(collect(voice.startListening("zh-TW"))).rejects.toBeInstanceOf(VoiceUnavailableError);
    await expect(collect(voice.startListening("zh-TW"))).rejects.toMatchObject({
      reason: "permission-denied",
    });
    expect(fake.calls.begin).toBe(0);
  });

  it("辨識服務中途失敗：事件流丟 VoiceUnavailableError(recognition-failed)", async () => {
    const fake = makeFakePort();
    const voice = createVoiceInput(fake.port);
    const collected = collect(voice.startListening("zh-TW"));
    await new Promise((r) => setTimeout(r, 0));
    fake.failSession(new Error("service down"));
    await expect(collected).rejects.toMatchObject({ reason: "recognition-failed" });
  });

  it("沒講半個字就放開：final 為空字串、流正常結束（不丟錯——沒聽到不是壞掉）", async () => {
    const fake = makeFakePort();
    const voice = createVoiceInput(fake.port);
    const collected = collect(voice.startListening("zh-TW"));
    await new Promise((r) => setTimeout(r, 0));
    await voice.stopListening();
    const events = await collected;
    expect(events).toEqual([{ kind: "final", text: "" }]);
  });

  it("stopListening 連呼兩次冪等（第二次不再呼叫埠的 end）", async () => {
    const fake = makeFakePort();
    const voice = createVoiceInput(fake.port);
    const collected = collect(voice.startListening("zh-TW"));
    await new Promise((r) => setTimeout(r, 0));
    await voice.stopListening();
    await voice.stopListening();
    expect(fake.calls.end).toBe(1);
    await collected;
  });

  it("M1 埠的 begin 失敗：事件流以 VoiceUnavailableError(recognition-failed) 收場", async () => {
    const fake = makeFakePort({
      begin: async () => {
        throw new Error("native start failed");
      },
    });
    const voice = createVoiceInput(fake.port);
    await expect(collect(voice.startListening("zh-TW"))).rejects.toMatchObject({
      reason: "recognition-failed",
    });
  });

  it("H3 埠的 end 失敗：stopListening 不往外丟、事件流以 recognition-failed 收尾（不卡住）", async () => {
    const fake = makeFakePort({
      end: async () => {
        throw new Error("native stop failed");
      },
    });
    const voice = createVoiceInput(fake.port);
    const collected = collect(voice.startListening("zh-TW"));
    await new Promise((r) => setTimeout(r, 0));
    await expect(voice.stopListening()).resolves.toBeUndefined();
    await expect(collected).rejects.toMatchObject({ reason: "recognition-failed" });
  });
});
