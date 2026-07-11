// @vitest-environment jsdom
//
// T-27：VoiceInputButton 元件測試——按住滾字、放開落稿不自動送、上滑取消、
// 自動送出開關含緩衝取消、權限被拒退打字（白話提示＋語音鍵降級隱藏）、桌機無語音即隱藏。
// 時鐘與語音 API 全走注入，不真等毫秒、不碰真外掛。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import { createRef } from "react";

// 手動 act() 需要明示測試環境支援（RTL 的 fireEvent 內建處理，這裡有裸 act 呼叫）。
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { VoiceInputButton } from "../../src/voice/VoiceInputButton";
import { VOICE_COPY } from "../../src/voice/types";
import type { VoiceInputApi, VoiceEvent, VoiceInputButtonHandle } from "../../src/voice/types";
import { VoiceUnavailableError } from "../../src/voice/types";

afterEach(cleanup);

/** 假時鐘：手動推進，杜絕真等毫秒。 */
function makeFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    clock: {
      now: () => now,
      setTimer: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimer: (id: number) => void timers.delete(id),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    pendingCount: () => timers.size,
  };
}

/** 可操控的假語音 API：測試手動推 partial、控制 final 內容與失敗。 */
function makeFakeVoice(finalText = "我想做一個記帳 App") {
  let push: ((e: VoiceEvent) => void) | null = null;
  let finish: (() => void) | null = null;
  let fail: ((err: unknown) => void) | null = null;
  const api: VoiceInputApi = {
    isAvailable: async () => true,
    startListening: () => ({
      [Symbol.asyncIterator]() {
        const queue: VoiceEvent[] = [];
        let notify: (() => void) | null = null;
        let done = false;
        let error: unknown = null;
        push = (e) => {
          queue.push(e);
          notify?.();
        };
        finish = () => {
          queue.push({ kind: "final", text: finalText });
          done = true;
          notify?.();
        };
        fail = (err) => {
          error = err;
          notify?.();
        };
        return {
          async next(): Promise<IteratorResult<VoiceEvent>> {
            for (;;) {
              if (error) throw error;
              const head = queue.shift();
              if (head) return { value: head, done: false };
              if (done) return { value: undefined, done: true };
              await new Promise<void>((r) => (notify = r));
              notify = null;
            }
          },
        };
      },
    }),
    stopListening: async () => finish?.(),
  };
  return {
    api,
    pushPartial: (text: string) => act(() => push?.({ kind: "partial", text })),
    failSession: (err: unknown) => act(() => fail?.(err)),
  };
}

/** jsdom 沒有完整 PointerEvent——用通用 Event 帶座標與 pointerId，元件只讀這兩個欄位。 */
function firePointer(el: Element, type: string, clientY: number, pointerId = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientY, pointerId });
  act(() => void el.dispatchEvent(event));
}

function renderButton(overrides: Partial<Parameters<typeof VoiceInputButton>[0]> = {}) {
  const fake = makeFakeVoice();
  const clockBox = makeFakeClock();
  const onPartial = vi.fn();
  const onFinal = vi.fn();
  const onCancel = vi.fn();
  const onUnavailable = vi.fn();
  const onAutoSend = vi.fn();
  const ref = createRef<VoiceInputButtonHandle>();
  render(
    <VoiceInputButton
      ref={ref}
      voice={fake.api}
      onPartial={onPartial}
      onFinal={onFinal}
      onCancel={onCancel}
      onUnavailable={onUnavailable}
      onAutoSend={onAutoSend}
      clock={clockBox.clock}
      {...overrides}
    />,
  );
  return { fake, clockBox, onPartial, onFinal, onCancel, onUnavailable, onAutoSend, ref };
}

async function holdButton() {
  const button = await screen.findByRole("button", { name: VOICE_COPY.holdToTalk });
  firePointer(button, "pointerdown", 500);
  // 等 startListening 的權限檢查與事件迴圈啟動
  await waitFor(() => expect(button.getAttribute("data-listening")).toBe("true"));
  return button;
}

describe("VoiceInputButton（按住說話）", () => {
  it("按住期間 partial 逐字滾出（onPartial 逐段收到）", async () => {
    const h = renderButton();
    await holdButton();
    h.fake.pushPartial("我想");
    h.fake.pushPartial("我想做一個");
    await waitFor(() => expect(h.onPartial).toHaveBeenCalledTimes(2));
    expect(h.onPartial).toHaveBeenLastCalledWith("我想做一個");
  });

  it("放開落稿：onFinal 收到定稿、預設不自動送出（onAutoSend 不被呼叫）", async () => {
    const h = renderButton();
    const button = await holdButton();
    firePointer(button, "pointerup", 500);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalledWith("我想做一個記帳 App"));
    h.clockBox.advance(60_000);
    expect(h.onAutoSend).not.toHaveBeenCalled();
    expect(h.onCancel).not.toHaveBeenCalled();
  });

  it("上滑取消：超過門檻放開 → onCancel、不落稿、不送出", async () => {
    const h = renderButton();
    const button = await holdButton();
    firePointer(button, "pointermove", 380); // 上滑 120px，超過門檻
    firePointer(button, "pointerup", 380);
    await waitFor(() => expect(h.onCancel).toHaveBeenCalledTimes(1));
    h.clockBox.advance(60_000);
    expect(h.onFinal).not.toHaveBeenCalled();
    expect(h.onAutoSend).not.toHaveBeenCalled();
  });

  it("自動送出開關開啟：放開先落稿，緩衝期滿才 onAutoSend；緩衝內取消則不送、留手動編輯", async () => {
    const h = renderButton({ autoSendEnabled: true });
    const button = await holdButton();
    firePointer(button, "pointerup", 500);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalledWith("我想做一個記帳 App"));
    expect(h.onAutoSend).not.toHaveBeenCalled(); // 緩衝中尚未送出

    h.clockBox.advance(10_000);
    expect(h.onAutoSend).toHaveBeenCalledWith("我想做一個記帳 App");
  });

  it("緩衝期內 cancelPendingAutoSend（點一下輸入框）→ 不自動送出", async () => {
    const h = renderButton({ autoSendEnabled: true });
    const button = await holdButton();
    firePointer(button, "pointerup", 500);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalled());
    act(() => h.ref.current?.cancelPendingAutoSend());
    h.clockBox.advance(60_000);
    expect(h.onAutoSend).not.toHaveBeenCalled();
    expect(h.clockBox.pendingCount()).toBe(0); // 計時器真的被清掉
  });

  it("辨識中途失敗：fail-closed 白話提示（沒聽清楚）、可繼續用打的（不隱藏語音鍵）", async () => {
    const h = renderButton();
    await holdButton();
    h.fake.failSession(new VoiceUnavailableError("recognition-failed"));
    await waitFor(() =>
      expect(h.onUnavailable).toHaveBeenCalledWith(VOICE_COPY.recognitionFailed),
    );
    expect(screen.queryByRole("button", { name: VOICE_COPY.holdToTalk })).not.toBeNull();
    expect(h.onFinal).not.toHaveBeenCalled();
  });

  it("權限被拒：白話引導到系統設定、語音鍵降級隱藏（輸入列照常打字——隱藏而非鎖死整列）", async () => {
    const fake = makeFakeVoice();
    const denyVoice: VoiceInputApi = {
      ...fake.api,
      startListening: () => ({
        // eslint-disable-next-line require-yield
        async *[Symbol.asyncIterator]() {
          throw new VoiceUnavailableError("permission-denied");
        },
      }),
    };
    const h = renderButton({ voice: denyVoice });
    const button = await screen.findByRole("button", { name: VOICE_COPY.holdToTalk });
    firePointer(button, "pointerdown", 500);
    await waitFor(() =>
      expect(h.onUnavailable).toHaveBeenCalledWith(VOICE_COPY.permissionDenied),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: VOICE_COPY.holdToTalk })).toBeNull(),
    );
  });

  it("桌機退化：isAvailable 為 false（無原生也無 Web Speech）→ 語音鍵不出現", async () => {
    const fake = makeFakeVoice();
    renderButton({ voice: { ...fake.api, isAvailable: async () => false } });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: VOICE_COPY.holdToTalk })).toBeNull(),
    );
  });

  // —— C1：pointer capture 與同指判定 ——

  it("C1 按下即以正確 pointerId 取得 pointer capture（jsdom 需手動掛 spy）", async () => {
    renderButton();
    const button = await screen.findByRole("button", { name: VOICE_COPY.holdToTalk });
    const capture = vi.fn();
    (button as unknown as { setPointerCapture: unknown }).setPointerCapture = capture;
    firePointer(button, "pointerdown", 500, 7);
    await waitFor(() => expect(button.getAttribute("data-listening")).toBe("true"));
    expect(capture).toHaveBeenCalledWith(7);
  });

  it("C1 異指事件被忽略：另一根手指的 move／up 不觸發取消也不結束按住", async () => {
    const h = renderButton();
    const button = await screen.findByRole("button", { name: VOICE_COPY.holdToTalk });
    firePointer(button, "pointerdown", 500, 7);
    await waitFor(() => expect(button.getAttribute("data-listening")).toBe("true"));
    // 第二指大幅上移＋放開——非按住那指，一律忽略
    firePointer(button, "pointermove", 200, 9);
    firePointer(button, "pointerup", 200, 9);
    expect(button.getAttribute("data-listening")).toBe("true");
    expect(h.onCancel).not.toHaveBeenCalled();
    // 原指正常放開 → 落稿（沒被第二指的上滑污染成取消）
    firePointer(button, "pointerup", 500, 7);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalledWith("我想做一個記帳 App"));
    expect(h.onCancel).not.toHaveBeenCalled();
  });

  it("C1 pointercancel 走取消路徑：系統收走手勢 → 字不送、不落稿", async () => {
    const h = renderButton();
    const button = await holdButton();
    firePointer(button, "pointercancel", 500);
    await waitFor(() => expect(h.onCancel).toHaveBeenCalledTimes(1));
    expect(h.onFinal).not.toHaveBeenCalled();
  });

  // —— H2：自動送出計時器的生命週期 ——

  it("H2 緩衝期間再按住第二段：舊計時器被清、絕不送出第一段舊文字", async () => {
    const h = renderButton({ autoSendEnabled: true });
    const button = await holdButton();
    firePointer(button, "pointerup", 500);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalledTimes(1));
    expect(h.clockBox.pendingCount()).toBe(1); // 第一段的緩衝計時器在跑

    firePointer(button, "pointerdown", 500); // 緩衝期內再按住
    await waitFor(() => expect(button.getAttribute("data-listening")).toBe("true"));
    expect(h.clockBox.pendingCount()).toBe(0); // 舊計時器已清
    h.clockBox.advance(60_000);
    expect(h.onAutoSend).not.toHaveBeenCalled(); // 第一段舊文字絕不被送出
  });

  it("H2 卸載後孤兒計時器不觸發 onAutoSend", async () => {
    const h = renderButton({ autoSendEnabled: true });
    const button = await holdButton();
    firePointer(button, "pointerup", 500);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalled());
    cleanup(); // 卸載
    h.clockBox.advance(60_000);
    expect(h.onAutoSend).not.toHaveBeenCalled();
  });

  // —— H3：stopListening 失敗防護 ——

  it("H3 stopListening 失敗：不卡「聽著呢」、無未捕獲 rejection、落稿照常", async () => {
    const fake = makeFakeVoice();
    const flakyVoice: VoiceInputApi = {
      ...fake.api,
      stopListening: async () => {
        // 先讓流正常收尾（模擬底層已停），再回報 end 階段的錯——按鍵的 .catch 必須接住
        await fake.api.stopListening();
        throw new Error("end failed");
      },
    };
    const h = renderButton({ voice: flakyVoice });
    const button = await holdButton();
    firePointer(button, "pointerup", 500);
    await waitFor(() => expect(h.onFinal).toHaveBeenCalledWith("我想做一個記帳 App"));
    await waitFor(() => expect(button.getAttribute("data-listening")).toBe("false"));
    // vitest 對未捕獲 rejection 會直接判紅——本測試通過即代表 .catch 有接住
  });
});
