// ⚠ 僅測試模式（T-25 e2e 縫）。
//
// 白話：Playwright e2e 不打真 API（BYOK 之下每次呼叫都是真金白銀，測試更不該碰網路），
// 所以組裝層留一道「縫」——當且僅當兩個條件同時成立時，引擎的模型呼叫改走預錄腳本：
//   1. 網址帶 ?e2e=1（一般使用者不會有）；
//   2. window.__jarvisE2E 存在（只有 Playwright 的 addInitScript 會在載入前塞進來）。
// 兩個條件缺一即走正常路徑；正式 build 雖含這段程式，但沒有注入的腳本就完全不啟用。
// 這道縫絕不觸碰金鑰、絕不發網路請求。
import type { EngineDeps } from "jarvis-core/src/engine";

type ApiPort = EngineDeps["api"];

/** 一輪腳本：對話呼叫吐 signals＋回覆；若引擎接著起草，draft 就是 emit_diagram 的入參。 */
export interface E2ETurnScript {
  signals: Record<string, unknown>;
  reply: string;
  draft?: Record<string, unknown>;
  /** 對話呼叫前的人工延遲毫秒（防重送測試用：讓「思考中」狀態停留夠久）。 */
  delayMs?: number;
}

export interface E2EScript {
  turns: E2ETurnScript[];
}

declare global {
  interface Window {
    __jarvisE2E?: E2EScript;
    __jarvisTest?: Record<string, unknown>;
  }
}

export function e2eSeamActive(): boolean {
  if (typeof window === "undefined") return false;
  const flagged = new URLSearchParams(window.location.search).get("e2e") === "1";
  return flagged && window.__jarvisE2E !== undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SCRIPT_USAGE = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 };

/** 預錄腳本的 ApiPort：零網路、零金鑰。turn 指標在「對話呼叫」結束時前進。 */
export function createScriptedApiPort(): ApiPort {
  let turnIndex = 0;
  return {
    async *streamMessage(req) {
      const script = window.__jarvisE2E;
      const isDraftCall = req.tools.some((t) => t.name === "emit_diagram");
      const turn = script?.turns[isDraftCall ? turnIndex - 1 : turnIndex];
      if (script === undefined || turn === undefined) {
        yield { kind: "error", errorMessage: "e2e 腳本用完了（腳本輪數少於實際對話輪數）" };
        return;
      }
      if (isDraftCall) {
        if (turn.draft === undefined) {
          yield { kind: "error", errorMessage: "e2e 腳本這一輪沒有 draft，引擎卻發了起草呼叫" };
          return;
        }
        yield { kind: "tool_call", toolCall: { name: "emit_diagram", input: turn.draft } };
        yield { kind: "usage", usage: SCRIPT_USAGE };
        yield { kind: "done" };
        return;
      }
      if (turn.delayMs !== undefined) await sleep(turn.delayMs);
      yield { kind: "tool_call", toolCall: { name: "report_signals", input: turn.signals } };
      yield { kind: "text_delta", textDelta: turn.reply };
      yield { kind: "usage", usage: SCRIPT_USAGE };
      yield { kind: "done" };
      turnIndex += 1;
    },
    getSessionUsage() {
      return { totalTokens: 0, estimatedUSD: 0, exceeded: false };
    },
  };
}
