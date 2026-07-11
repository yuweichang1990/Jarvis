// createVoiceInput（T-27）：把底層語音埠（SpeechPort）包成正典三函式（03-interfaces §4.4）。
//
// 白話：按住（startListening）拿到一條事件流，講話期間逐字吐 partial；放開
// （stopListening）讓流吐出 final（取最後一段累積辨識稿）後正常結束。權限被拒或
// 辨識服務失敗，事件流以 VoiceUnavailableError 收場（fail-closed，UI 白話提示退打字）。
// 「沒聽到半個字」不是錯誤——final 是空字串，由人決定要不要再說一次。

import { VoiceUnavailableError } from "./types";
import type { SpeechPort, VoiceEvent, VoiceInputApi } from "./types";

/** 進行中辨識工作階段的內部狀態（事件佇列＋喚醒訊號）。 */
interface Session {
  queue: string[];
  lastText: string;
  stopped: boolean;
  failure: unknown;
  notify: (() => void) | null;
  endCalled: boolean;
}

function wake(session: Session): void {
  session.notify?.();
  session.notify = null;
}

export function createVoiceInput(port: SpeechPort): VoiceInputApi {
  let current: Session | null = null;

  async function* listen(lang: "zh-TW", session: Session): AsyncGenerator<VoiceEvent> {
    if (!(await port.ensurePermission())) {
      throw new VoiceUnavailableError("permission-denied");
    }
    if (!(await port.available())) {
      throw new VoiceUnavailableError("not-available");
    }
    try {
      await port.begin(lang, {
        onText: (text) => {
          session.lastText = text;
          session.queue.push(text);
          wake(session);
        },
        onError: (err) => {
          session.failure = err;
          wake(session);
        },
      });
    } catch (err) {
      // M1：埠起步失敗統一收斂成正典錯誤型別（合約：權限被拒或辨識服務失敗丟
      // VoiceUnavailableError，03-interfaces §4.4）。
      throw err instanceof VoiceUnavailableError
        ? err
        : new VoiceUnavailableError("recognition-failed", String(err));
    }

    for (;;) {
      if (session.failure !== undefined && session.failure !== null) {
        const err = session.failure;
        throw err instanceof VoiceUnavailableError
          ? err
          : new VoiceUnavailableError("recognition-failed", String(err));
      }
      const head = session.queue.shift();
      if (head !== undefined) {
        yield { kind: "partial", text: head };
        continue;
      }
      if (session.stopped) {
        yield { kind: "final", text: session.lastText };
        return;
      }
      await new Promise<void>((resolve) => {
        session.notify = resolve;
      });
    }
  }

  return {
    startListening(lang: "zh-TW"): AsyncIterable<VoiceEvent> {
      const session: Session = {
        queue: [],
        lastText: "",
        stopped: false,
        failure: null,
        notify: null,
        endCalled: false,
      };
      current = session;
      return listen(lang, session);
    },

    async stopListening(): Promise<void> {
      const session = current;
      if (session === null || session.endCalled) return;
      session.endCalled = true;
      try {
        await port.end();
      } catch (err) {
        // H3：底層停止失敗也不能讓 UI 卡在「聽著呢」——記 failure 讓事件迴圈以
        // recognition-failed 收尾（UI 白話提示、退回打字），本函式自己不往外丟。
        session.failure =
          err instanceof VoiceUnavailableError
            ? err
            : new VoiceUnavailableError("recognition-failed", String(err));
      } finally {
        session.stopped = true;
        wake(session);
      }
    },

    isAvailable(): Promise<boolean> {
      return port.available();
    },
  };
}
