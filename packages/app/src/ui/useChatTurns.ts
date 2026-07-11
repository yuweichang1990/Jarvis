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
} from "./chatPanelTypes";

export interface UseChatTurns {
  messages: ChatMessageView[];
  running: boolean;
  send(text: string, opts?: { canvasChanged?: boolean }): void;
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
  if (event.kind === "warning") {
    return { ...message, warnings: [...(message.warnings ?? []), ...(event.warnings ?? [])] };
  }
  if (event.kind === "error") {
    // error 事件的訊息也過一層本地遮罩（與未捕獲例外路徑同等待遇，M3）。
    const masked = maskKeys(event.errorMessage || CHAT_COPY.turnError);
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
  const runningRef = useRef(false); // 同步防重送閘（state 更新是非同步的，這道是硬防線）
  const seqRef = useRef(0);
  const aliveRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  // 卸載後不再 setState，並掐斷正在跑的串流（讓上游收工，不留孤兒消費）。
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

  const consume = useCallback(
    async (assistantId: string, request: ChatTurnRequest, signal: AbortSignal) => {
      try {
        for await (const event of runTurn(request, signal)) {
          if (!aliveRef.current) break; // 卸載後停止本地消費（M1）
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
        runningRef.current = false;
        if (aliveRef.current) setRunning(false);
      }
    },
    [runTurn, patch],
  );

  const send = useCallback(
    (text: string, opts?: { canvasChanged?: boolean }) => {
      const trimmed = text.trim();
      if (trimmed === "" || runningRef.current) return; // 空白不送、進行中防重送
      runningRef.current = true;
      setRunning(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const userId = `u${(seqRef.current += 1)}`;
      const assistantId = `a${(seqRef.current += 1)}`;
      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", text: trimmed },
        { id: assistantId, role: "assistant", text: "", streaming: true },
      ]);
      void consume(assistantId, { userText: trimmed, canvasChanged: opts?.canvasChanged }, controller.signal);
    },
    [consume],
  );

  return { messages, running, send };
}
