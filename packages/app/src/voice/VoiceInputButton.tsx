// VoiceInputButton（T-27）：按住說話的大圓鍵。
//
// 白話：按住開始辨識（輸入列即時滾出逐字稿）、放開落稿進輸入框等人確認（預設不自動送出
// ——BYOK 下每次誤送都是真金白銀，FR-20）、按住途中上滑取消（字不送也不留）。設定開了
// 「放開自動送出」才在放開後起一小段緩衝，期間點一下輸入框（cancelPendingAutoSend）即
// 取消自動送出、進入手動編輯。權限被拒：白話引導到系統設定、語音鍵降級隱藏；辨識失敗：
// 提示「沒聽清楚」、語音鍵照常（05-flows §3.f 的四條退路）。
// 本元件不做清洗、不觸發 AI 呼叫——文字經 onFinal 交給 ChatPanel 輸入框，送出時由引擎
// 過 Sanitize（不變式 15）。

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { prefersReducedMotion, TOKENS } from "../ui/theme";
import { isSwipeCancel } from "./swipeCancel";
import { AUTO_SEND_BUFFER_MS, VOICE_COPY, VoiceUnavailableError } from "./types";
import type { VoiceClock, VoiceInputApi, VoiceInputButtonHandle } from "./types";

export interface VoiceInputButtonProps {
  voice: VoiceInputApi;
  /** 按住期間的逐字稿更新（滾進輸入列）。 */
  onPartial(text: string): void;
  /** 放開後的定稿（落入輸入框等確認；不自動送出）。 */
  onFinal(text: string): void;
  /** 上滑取消：字不送、也不留（呼叫端清掉輸入列的暫顯稿）。 */
  onCancel(): void;
  /** fail-closed 白話提示（沒聽清楚／引導開權限）。 */
  onUnavailable(message: string): void;
  /** 「放開自動送出」開關（設定頁）；預設關＝手動確認送出。 */
  autoSendEnabled?: boolean;
  /** 緩衝期滿的自動送出（開關開啟時才會被呼叫）。 */
  onAutoSend?(text: string): void;
  /** 緩衝毫秒數；暫定 1500，真機調參。 */
  autoSendBufferMs?: number;
  /** 可注入時鐘（測試用假時鐘；預設真實 setTimeout）。 */
  clock?: VoiceClock;
}

const realClock: VoiceClock = {
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms) as unknown as number,
  clearTimer: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
};

// 聆聽色收斂到唯一強調色 token（原 #2563eb 併入 #2d6cdf，決策 2026-07-12
// revoke-theme-exemption 第 5 條）；減少動態偏好開啟時不放大、不過場。
const buttonStyle = (listening: boolean, reduceMotion: boolean): CSSProperties => ({
  width: 56,
  height: 56,
  borderRadius: "50%",
  border: "none",
  fontSize: 22,
  cursor: "pointer",
  touchAction: "none",
  background: listening ? TOKENS.accent : TOKENS.surfaceStrong,
  color: listening ? TOKENS.onAccent : TOKENS.text,
  transform: listening && !reduceMotion ? "scale(1.15)" : "scale(1)",
  transition: reduceMotion ? "none" : "transform 120ms ease",
});

export const VoiceInputButton = forwardRef<VoiceInputButtonHandle, VoiceInputButtonProps>(
  function VoiceInputButton(props, ref) {
    const clock = props.clock ?? realClock;
    const bufferMs = props.autoSendBufferMs ?? AUTO_SEND_BUFFER_MS;

    // null＝能力偵測中（先不畫）；false＝本裝置沒語音（整顆隱藏，純打字）。
    const [available, setAvailable] = useState<boolean | null>(null);
    // 權限被拒後降級隱藏（輸入列照常打字）。
    const [degraded, setDegraded] = useState(false);
    const [listening, setListening] = useState(false);

    const pressStartYRef = useRef(0);
    const cancelledRef = useRef(false);
    const autoSendTimerRef = useRef<number | null>(null);
    const aliveRef = useRef(true);
    // C1：按住那根指頭的 pointerId——move／up／cancel 只認同一根，異指一律忽略
    // （iPad 上第二根手指誤觸不得污染按住手勢）。null＝目前沒有按住中的指頭。
    const activePointerIdRef = useRef<number | null>(null);

    useEffect(() => {
      aliveRef.current = true;
      let stale = false;
      void props.voice.isAvailable().then((ok) => {
        if (!stale && aliveRef.current) setAvailable(ok);
      });
      return () => {
        stale = true;
        aliveRef.current = false;
        clearPendingAutoSend();
        props.voice.stopListening().catch(() => {
          /* H3：卸載時的停止失敗無 UI 可退，靜默即可（事件迴圈已隨 aliveRef 停止） */
        });
      };
      // voice 與 clock 由組裝層以穩定參照注入（同 FileCabinet 慣例）。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function clearPendingAutoSend() {
      if (autoSendTimerRef.current !== null) {
        clock.clearTimer(autoSendTimerRef.current);
        autoSendTimerRef.current = null;
      }
    }

    useImperativeHandle(ref, () => ({ cancelPendingAutoSend: clearPendingAutoSend }), [clock]);

    function scheduleAutoSend(text: string) {
      if (!props.autoSendEnabled || !props.onAutoSend) return;
      const send = props.onAutoSend;
      // H2：先清舊計時器——上一段的緩衝絕不能把舊文字送出去。
      clearPendingAutoSend();
      autoSendTimerRef.current = clock.setTimer(() => {
        autoSendTimerRef.current = null;
        if (aliveRef.current) send(text); // H2：卸載後的孤兒計時器不觸發送出
      }, bufferMs);
    }

    function handleFailure(err: unknown) {
      if (!aliveRef.current) return;
      const reason = err instanceof VoiceUnavailableError ? err.reason : "recognition-failed";
      if (reason === "permission-denied") {
        setDegraded(true);
        props.onUnavailable(VOICE_COPY.permissionDenied);
      } else {
        props.onUnavailable(VOICE_COPY.recognitionFailed);
      }
    }

    async function consume() {
      try {
        for await (const event of props.voice.startListening("zh-TW")) {
          if (!aliveRef.current) break;
          if (event.kind === "partial") {
            if (!cancelledRef.current) props.onPartial(event.text);
          } else if (cancelledRef.current) {
            props.onCancel();
          } else {
            props.onFinal(event.text);
            scheduleAutoSend(event.text);
          }
        }
      } catch (err) {
        handleFailure(err);
      } finally {
        if (aliveRef.current) setListening(false);
      }
    }

    /** C1：這個事件是不是按住那根指頭發的（異指一律忽略）。 */
    function isActivePointer(event: ReactPointerEvent<HTMLButtonElement>): boolean {
      return activePointerIdRef.current !== null && event.pointerId === activePointerIdRef.current;
    }

    function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
      if (listening) return;
      pressStartYRef.current = event.clientY;
      cancelledRef.current = false;
      activePointerIdRef.current = event.pointerId;
      // C1：取得 pointer capture——指頭滑出按鍵範圍仍收得到 move／up（真機防丟事件）；
      // jsdom 沒實作這個 API，包 try 不炸測試環境。
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        /* 環境不支援即略過 */
      }
      // H2：新一段開始，上一段殘留的自動送出緩衝立即作廢。
      clearPendingAutoSend();
      setListening(true);
      void consume();
    }

    function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
      if (!listening || cancelledRef.current || !isActivePointer(event)) return;
      if (isSwipeCancel(pressStartYRef.current, event.clientY)) cancelledRef.current = true;
    }

    function stopActivePress() {
      activePointerIdRef.current = null;
      props.voice.stopListening().catch(() => {
        /* H3：停止失敗由事件流的 failure 路徑收尾（recognition-failed → 白話提示退打字） */
      });
    }

    function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
      if (!listening || !isActivePointer(event)) return;
      stopActivePress();
    }

    /** C1：pointercancel＝系統收走手勢（手掌誤觸、系統手勢）——走取消路徑，字不送也不留。 */
    function onPointerCancel(event: ReactPointerEvent<HTMLButtonElement>) {
      if (!listening || !isActivePointer(event)) return;
      cancelledRef.current = true;
      stopActivePress();
    }

    if (available !== true || degraded) return null;

    return (
      <button
        type="button"
        aria-label={VOICE_COPY.holdToTalk}
        aria-pressed={listening}
        data-listening={listening ? "true" : "false"}
        style={buttonStyle(listening, prefersReducedMotion())}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        🎙
      </button>
    );
  },
);
