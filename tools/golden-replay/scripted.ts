// golden-replay：預錄式 ApiPort（離線模式）。
// 依「請求掛了哪些工具」分流：掛 report_signals 的是對話輪（吐回覆文字＋感知訊號），
// 只掛 emit_diagram 的是起草輪（吐該輪預錄的草稿）。輪次計數只在對話輪前進。

import type {
  ApiPort,
  EngineStreamEvent,
  EngineStreamRequest,
} from "../../packages/core/src/engine/types";

export interface RecordedTurn {
  reply: string;
  signal: {
    phase: string;
    intentCategory: string;
    axisMaturity: { problemAndAudience: number; userFlow: number; businessValue: number };
  };
  draft?: Record<string, unknown>;
}

export interface Recordings {
  turns: RecordedTurn[];
}

const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };

export function makeScriptedApi(recordings: Recordings): ApiPort {
  let turnIndex = -1;

  async function* stream(req: EngineStreamRequest): AsyncGenerator<EngineStreamEvent> {
    const toolNames = req.tools.map((t) => t.name);
    if (toolNames.includes("report_signals")) {
      turnIndex += 1;
      const rec = recordings.turns[turnIndex];
      if (rec === undefined) {
        yield { kind: "error", errorMessage: `預錄回應用罄（第 ${turnIndex + 1} 輪）` };
        return;
      }
      yield { kind: "text_delta", textDelta: rec.reply };
      yield { kind: "tool_call", toolCall: { name: "report_signals", input: rec.signal } };
      yield { kind: "usage", usage: { ...ZERO_USAGE } };
      yield { kind: "done" };
      return;
    }
    if (toolNames.includes("emit_diagram")) {
      const rec = recordings.turns[turnIndex];
      if (rec?.draft === undefined) {
        yield { kind: "error", errorMessage: `第 ${turnIndex + 1} 輪沒有預錄草稿，引擎卻發起了起草呼叫` };
        return;
      }
      yield { kind: "tool_call", toolCall: { name: "emit_diagram", input: rec.draft } };
      yield { kind: "usage", usage: { ...ZERO_USAGE } };
      yield { kind: "done" };
      return;
    }
    yield { kind: "error", errorMessage: `未預期的工具組合：${toolNames.join(", ")}` };
  }

  return {
    streamMessage: stream,
    getSessionUsage: () => ({ totalTokens: 0, estimatedUSD: 0, exceeded: false }),
  };
}
