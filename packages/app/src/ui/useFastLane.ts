// F3 熟手快車道的動作接線（決策 2026-07-15 expert-fast-lane）。
//
// 白話：這個 hook 把「就畫／先別畫／命令面板四條指令」的按下行為收在一處，
// 讓 ChatPanel 只管畫面、不塞一堆 handler。三件事：
//   1. 就畫（justDraw）＝把輸入框內容連 forceDraw 送出（空的話送一句極短「就畫」意圖）；
//   2. 先別畫（dontDraw）＝連 parkedPause 送出讓引擎回到續問，並亮一句逐字回饋；
//   3. 命令面板一條指令（runCommand）＝經決定性映射（不經 LLM）落地成上面的動作或填輸入框。
// 「先別畫」的可用性條件（剛交付過圖）由呼叫端把 deliveredDiagram 傳進來，這裡再 fail-closed
// 守一次：條件不成立就不動作，不會誤送 parkedPause。
import { useCallback, useEffect, useState } from "react";
import { CHAT_COPY } from "./chatPanelTypes";
import type { SendOptions } from "./useChatTurns";
import { resolvePaletteAction, type PaletteCommandId } from "./commandPaletteActions";

export interface FastLaneDeps {
  /** 送一句（走既有防重送閘）；回傳「有沒有真的開跑」。 */
  send(text: string, opts?: SendOptions): boolean;
  /** 目前輸入框內容（送出後由呼叫端清空）。 */
  pending: string;
  setPending(text: string): void;
  /** 送出時附帶的「畫布已變」提示（沿用面板的既有值）。 */
  canvasChanged: boolean;
  /** 回合進行中（進行中兩顆接棒鍵都不觸發）。 */
  running: boolean;
  /** 上一輪剛交付一張圖（先別畫的可用性條件）。 */
  deliveredDiagram: boolean;
}

export interface FastLane {
  /** 按「先別畫」後亮的逐字回饋（「好，圖先放著，我們繼續聊。」）。 */
  parkedAck: boolean;
  justDraw(): void;
  dontDraw(): void;
  /** 命令面板一條指令落地（決定性映射，不經 LLM）。 */
  runCommand(id: PaletteCommandId): void;
  /** 收起先別畫回饋句（一般送出時呼叫，不讓它跨輪殘留）。 */
  dismissAck(): void;
}

export function useFastLane(deps: FastLaneDeps): FastLane {
  const { send, pending, setPending, canvasChanged, running, deliveredDiagram } = deps;
  const [parkedAck, setParkedAck] = useState(false);

  // 又交付了新的一張圖：離開「先放著」的狀態，收起上一次的回饋句。
  useEffect(() => {
    if (deliveredDiagram) setParkedAck(false);
  }, [deliveredDiagram]);

  const justDraw = useCallback((): void => {
    if (running) return;
    // 空輸入也能「就畫」（熟手不必先打字）：送一句極短的「就畫」意圖。
    const text = pending.trim() !== "" ? pending : CHAT_COPY.justDrawLabel;
    if (send(text, { canvasChanged, forceDraw: true })) {
      setPending("");
      setParkedAck(false);
    }
  }, [running, pending, send, canvasChanged, setPending]);

  const dontDraw = useCallback((): void => {
    if (running || !deliveredDiagram) return; // 可用性條件：只在剛交付過圖後（fail-closed）
    const text = pending.trim() !== "" ? pending : CHAT_COPY.dontDrawLabel;
    if (send(text, { canvasChanged, parkedPause: true })) {
      setPending("");
      setParkedAck(true); // 逐字回饋：好，圖先放著，我們繼續聊。
    }
  }, [running, deliveredDiagram, pending, send, canvasChanged, setPending]);

  const runCommand = useCallback(
    (id: PaletteCommandId): void => {
      const action = resolvePaletteAction(id);
      switch (action.kind) {
        case "force-draw":
          justDraw();
          break;
        case "parked-pause":
          dontDraw(); // dontDraw 自帶可用性守門，不必再判一次
          break;
        case "send":
          if (send(action.text, { canvasChanged })) setParkedAck(false);
          break;
        case "fill":
          setPending(action.text); // 只填輸入框、不送出
          break;
        case "none":
          break; // 未知指令：不動作（fail-closed）
      }
    },
    [justDraw, dontDraw, send, canvasChanged, setPending],
  );

  const dismissAck = useCallback((): void => setParkedAck(false), []);

  return { parkedAck, justDraw, dontDraw, runCommand, dismissAck };
}
