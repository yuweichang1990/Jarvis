// T-27（H1）：capacitorSpeechPort 的原生時序——外掛的 start 在 partialResults 模式下
// 早早 resolve，辨識途中被系統中止不會讓那顆 promise 再 reject；真正的中途訊號是
// listeningState 轉 "stopped"。斷言：非我方 end() 觸發的 stopped → onError（fail-closed）；
// 我方 end() 觸發的 stopped → 不誤報錯。
import { describe, expect, it, vi } from "vitest";
import { capacitorSpeechPort } from "../../src/voice/adapters";
import type { CapacitorSpeechPluginLike } from "../../src/voice/adapters";

function makeFakePlugin() {
  const listeners = new Map<string, (data: unknown) => void>();
  const plugin: CapacitorSpeechPluginLike = {
    available: async () => ({ available: true }),
    start: async () => ({}),
    stop: async () => undefined,
    checkPermissions: async () => ({ speechRecognition: "granted" }),
    requestPermissions: async () => ({ speechRecognition: "granted" }),
    addListener: async (eventName, listenerFunc) => {
      listeners.set(eventName, listenerFunc as (data: unknown) => void);
      return { remove: async () => undefined };
    },
    removeAllListeners: async () => {
      listeners.clear();
    },
  };
  return {
    plugin,
    emit(eventName: string, data: unknown) {
      listeners.get(eventName)?.(data);
    },
  };
}

describe("capacitorSpeechPort（原生外掛時序）", () => {
  it("辨識途中外掛回報 listeningState=stopped（非我方 end）→ onError 被呼叫", async () => {
    const fake = makeFakePlugin();
    const port = capacitorSpeechPort(fake.plugin);
    const onError = vi.fn();
    await port.begin("zh-TW", { onText: vi.fn(), onError });

    fake.emit("listeningState", { status: "stopped" });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("我方 end() 觸發的 stopped → 不誤報錯", async () => {
    const fake = makeFakePlugin();
    const port = capacitorSpeechPort(fake.plugin);
    const onError = vi.fn();
    await port.begin("zh-TW", { onText: vi.fn(), onError });

    await port.end();
    fake.emit("listeningState", { status: "stopped" }); // stop() 之後外掛照常廣播
    expect(onError).not.toHaveBeenCalled();
  });

  it("partialResults 事件轉 onText（累積稿第一筆）", async () => {
    const fake = makeFakePlugin();
    const port = capacitorSpeechPort(fake.plugin);
    const onText = vi.fn();
    await port.begin("zh-TW", { onText, onError: vi.fn() });

    fake.emit("partialResults", { matches: ["我想做一個記帳"] });
    expect(onText).toHaveBeenCalledWith("我想做一個記帳");
  });

  it("listeningState=started 不觸發任何回報", async () => {
    const fake = makeFakePlugin();
    const port = capacitorSpeechPort(fake.plugin);
    const onError = vi.fn();
    await port.begin("zh-TW", { onText: vi.fn(), onError });

    fake.emit("listeningState", { status: "started" });
    expect(onError).not.toHaveBeenCalled();
  });
});
