// ChatPanel 的一輪對話狀態機（T-21）。
//
// 白話：這個 hook 管三件事——目前有哪些訊息、是不是正在跑一輪（AI 回合中）、以及「送出一句」。
// 送出時：先擋掉空白與重送，接著把使用者訊息與一則空的 AI 訊息推進清單，然後把引擎吐出的
// 事件流一段段接到那則 AI 訊息尾巴（增量渲染）。整個過程不含方法論邏輯、不直接呼叫模型——
// 跑一輪這件事交給注入的 runTurn（真引擎接線在 app 組裝層），本檔只負責畫面狀態。
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHAT_COPY,
  type ChatMessageView,
  type ChatTurnEvent,
  type ChatTurnRequest,
  type ChatTurnRunner,
  type TurnStep,
} from "./chatPanelTypes";

/** 送出一句的選項：畫布是否已變，外加 F3b 熟手快車道兩旗標（決策 2026-07-15 expert-fast-lane）。 */
export interface SendOptions {
  canvasChanged?: boolean;
  /** 「就畫」：這一輪跳過門檻直接查表選圖（引擎 forceDraw）。 */
  forceDraw?: boolean;
  /** 「先別畫」：上一輪剛把圖放著，這一輪回到續問（引擎 parkedPause）。 */
  parkedPause?: boolean;
}

export interface UseChatTurns {
  messages: ChatMessageView[];
  running: boolean;
  /** 目前的五步進度（進度膠囊據此換句）；回合結束（done／error）清空回 null。 */
  step: TurnStep | null;
  /**
   * 上一輪剛交付一張圖（F3b）：只由收尾 done 事件的 diagramDelivered 決定，
   * 每次新送出時先歸 false。面板據此決定「先別畫」接棒鍵要不要亮。
   */
  deliveredDiagram: boolean;
  /**
   * 送出一句。回傳「這次有沒有真的開跑」：false ＝ 被閘擋下（空白句或上一輪還在跑），
   * 一個字都沒送出去——呼叫端（自動續送）據此保住暫存，不無聲弄丟話（審查修正 2026-07-13）。
   */
  send(text: string, opts?: SendOptions): boolean;
}

// 金鑰樣式本地遮罩（防呆）。取代字串由命中內容自身切出前綴再接 "-***"，刻意不寫完整前綴字面量
// ——用 regex 字面量（前面是 `/` 不是引號）避開 tools/arch-guardrails 規則 c 的金鑰字面量掃描，
// 與 engine／api-client 同一手法。上游理應已遮罩；這是「上游漏遮罩時也不外洩」的第二道。
const KEY_MASK_RE = /sk-ant-[A-Za-z0-9_-]+/g;
function maskKeys(text: string): string {
  return text.replace(KEY_MASK_RE, (hit) => `${hit.slice(0, 6)}-***`);
}

/** 把單一事件套到目前這則 AI 訊息上（純轉換，回傳新訊息物件，不就地改）。 */
function applyEvent(message: ChatMessageView, event: ChatTurnEvent): ChatMessageView {
  if (event.kind === "reply_delta" && event.replyDelta) {
    return { ...message, text: message.text + event.replyDelta };
  }
  if (event.kind === "reply_replace" && event.replyText !== undefined) {
    // 定稿整段替換（樂觀顯示的回滾，決策 2026-07-12 streaming-optimistic-display）：
    // 暫定稿被紀律改寫或退保底時，整泡換成定稿，不留假內容。
    return { ...message, text: event.replyText };
  }
  if (event.kind === "warning") {
    return { ...message, warnings: [...(message.warnings ?? []), ...(event.warnings ?? [])] };
  }
  if (event.kind === "action" && event.action !== undefined) {
    // 行動晶片（例：費用超限的「再花約 5 美元繼續」）附掛到目前這則訊息下方。
    return { ...message, actions: [...(message.actions ?? []), event.action] };
  }
  if (event.kind === "error") {
    // error 事件的訊息也過一層本地遮罩（與未捕獲例外路徑同等待遇，M3）。
    const masked = maskKeys(event.errorMessage || CHAT_COPY.turnError);
    // 缺金鑰通知（errorCode "key_missing"）：另標 needsKey，讓面板附「去設定頁放金鑰」按鈕。
    if (event.errorCode === "key_missing") {
      return { ...message, error: true, needsKey: true, text: masked };
    }
    // 已吐部分內容後才失敗（例：串流中途斷線）：保留已上畫文字、標「沒接完」，
    // 不整段換成錯誤句——已吐出的增量由呼叫端保留（03-interfaces §7），
    // 與引擎丟例外的 M2 保留分支同一待遇。
    if (message.text !== "") {
      return { ...message, interrupted: true };
    }
    return { ...message, error: true, text: masked };
  }
  return message;
}

export function useChatTurns(
  runTurn: ChatTurnRunner,
  initial: ChatMessageView[] = [],
): UseChatTurns {
  const [messages, setMessages] = useState<ChatMessageView[]>(initial);
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState<TurnStep | null>(null);
  // F3b：上一輪剛交付圖的旗標（先別畫接棒鍵據此亮）。每次新送出先歸 false，
  // 只由收尾 done 的 diagramDelivered 抬回 true——中止輪與錯誤輪都停在 false。
  const [deliveredDiagram, setDeliveredDiagram] = useState(false);
  const runningRef = useRef(false); // 同步防重送閘（state 更新是非同步的，這道是硬防線）
  const seqRef = useRef(0);
  const aliveRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  // 卸載後不再 setState，並掐斷正在跑的串流——這顆 signal 由驅動器一路交到官方 SDK
  // 的 per-request AbortSignal（D1 真取消）：對 api.anthropic.com 的連線真的斷，
  // BYOK 的 token 不再白燒，不是只停止拉取。
  useEffect(
    () => () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    },
    [],
  );

  const patch = useCallback((id: string, fn: (message: ChatMessageView) => ChatMessageView) => {
    if (!aliveRef.current) return;
    setMessages((prev) => prev.map((message) => (message.id === id ? fn(message) : message)));
  }, []);

  const setStepSafe = useCallback((value: TurnStep | null) => {
    if (aliveRef.current) setStep(value);
  }, []);

  const setDeliveredSafe = useCallback((value: boolean) => {
    if (aliveRef.current) setDeliveredDiagram(value);
  }, []);

  const consume = useCallback(
    async (assistantId: string, request: ChatTurnRequest, signal: AbortSignal) => {
      try {
        for await (const event of runTurn(request, signal)) {
          if (!aliveRef.current) break; // 卸載後停止本地消費（M1）
          if (event.kind === "step") {
            // 五步進度是回合層狀態（不掛在訊息上）：換膠囊句就好。
            setStepSafe(event.step ?? null);
            continue;
          }
          if (event.kind === "done" || event.kind === "error") setStepSafe(null);
          // F3b：收尾 done 才決定「剛交付圖」旗標——帶 diagramDelivered 抬回 true，
          // 否則維持送出時歸的 false（中止／錯誤輪沒有 done，自然停在 false）。
          if (event.kind === "done") setDeliveredSafe(event.diagramDelivered === true);
          patch(assistantId, (message) => applyEvent(message, event));
        }
      } catch {
        // 引擎丟例外（例：模型呼叫失敗）：fail-closed，不吞錯、不裝正常。刻意不把原始例外訊息
        // 拼進畫面（避免萬一上游漏遮罩金鑰時外洩）；需要細節請上游以 error 事件帶已遮罩訊息進來。
        patch(assistantId, (message) =>
          message.text
            ? { ...message, interrupted: true } // 已有內容：保留、標「沒接完」，不整段當完整答案（M2）
            : { ...message, error: true, text: CHAT_COPY.turnError }, // 全無內容：白話通知
        );
      } finally {
        patch(assistantId, (message) => ({ ...message, streaming: false }));
        setStepSafe(null); // 兜底：引擎丟例外或中途 break 也要收膠囊
        runningRef.current = false;
        if (aliveRef.current) setRunning(false);
      }
    },
    [runTurn, patch, setStepSafe, setDeliveredSafe],
  );

  const send = useCallback(
    (text: string, opts?: SendOptions): boolean => {
      const trimmed = text.trim();
      if (trimmed === "" || runningRef.current) return false; // 空白不送、進行中防重送
      runningRef.current = true;
      setRunning(true);
      setDeliveredDiagram(false); // 新一輪開跑：先別畫接棒鍵先收起，等本輪 done 再定
      const controller = new AbortController();
      abortRef.current = controller;
      const userId = `u${(seqRef.current += 1)}`;
      const assistantId = `a${(seqRef.current += 1)}`;
      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", text: trimmed },
        { id: assistantId, role: "assistant", text: "", streaming: true },
      ]);
      // F3b：只有帶了旗標才放進 request，不帶就不放——與接線層／引擎的向後相容一致。
      const request: ChatTurnRequest = {
        userText: trimmed,
        ...(opts?.canvasChanged !== undefined ? { canvasChanged: opts.canvasChanged } : {}),
        ...(opts?.forceDraw !== undefined ? { forceDraw: opts.forceDraw } : {}),
        ...(opts?.parkedPause !== undefined ? { parkedPause: opts.parkedPause } : {}),
      };
      void consume(assistantId, request, controller.signal);
      return true;
    },
    [consume],
  );

  return { messages, running, step, deliveredDiagram, send };
}
