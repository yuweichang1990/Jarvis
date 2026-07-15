// ⚠ 僅測試模式（T-25 e2e 縫）。
//
// 白話：Playwright e2e 不打真 API（BYOK 之下每次呼叫都是真金白銀，測試更不該碰網路），
// 所以組裝層留一道「縫」——當且僅當兩個條件同時成立時，引擎的模型呼叫改走預錄腳本：
//   1. 網址帶 ?e2e=1（一般使用者不會有）；
//   2. window.__jarvisE2E 存在（只有 Playwright 的 addInitScript 會在載入前塞進來）。
// 兩個條件缺一即走正常路徑；正式 build 雖含這段程式，但沒有注入的腳本就完全不啟用。
// 這道縫絕不觸碰金鑰、絕不發網路請求。
import type { EngineDeps } from "jarvis-core/src/engine";
import { KeyMissingError } from "../api-client";
import type { SessionUsage, UsageLedger } from "../api-client";

type ApiPort = EngineDeps["api"];

/**
 * 一輪腳本：對話呼叫吐 signals＋回覆；若引擎接著起草，draft 就是 emit_diagram 的入參。
 * keyMissing 為 true 的一輪改為模擬「還沒有可用金鑰」：對話呼叫直接丟 KeyMissingError
 * （與真 ApiClient 同一條路徑），讓 e2e 走得到缺金鑰引路（此時 signals／reply 可省略）。
 */
export interface E2ETurnScript {
  signals?: Record<string, unknown>;
  reply?: string;
  draft?: Record<string, unknown>;
  /** 對話呼叫前的人工延遲毫秒（防重送測試用：讓「思考中」狀態停留夠久）。 */
  delayMs?: number;
  /** 模擬缺金鑰：這一輪丟 KeyMissingError；輪指標照樣前進，續送會消耗下一輪腳本。 */
  keyMissing?: boolean;
  /**
   * 這一輪「對話呼叫」結束時把本場累計覆寫成這些值（絕對值，不是加總），
   * 讓 e2e 能驅動費用小燈的三級變色與軟上限護欄；省略欄位＝該欄不動。
   */
  usageAfter?: E2EUsageScript;
}

/**
 * 腳本注入的本場累計（僅測試模式）：寫進真 ApiClient 的共用帳本，
 * exceeded 由真軟上限判定——晶片調高上限後，護欄會真的鬆開（腳本不用自己算 exceeded）。
 */
export interface E2EUsageScript {
  totalTokens?: number;
  estimatedUSD?: number;
  /** 模擬估價失敗（fail-closed：小燈亮紅、引擎超限攔停）。 */
  estimationFailed?: boolean;
}

export interface E2EScript {
  turns: E2ETurnScript[];
  /** 開場靜態累計：建 port 時覆寫一次（例：一開場就超限）；之後由各輪 usageAfter 接手。 */
  usage?: E2EUsageScript;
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

// ── 腳本回覆切段（決策 2026-07-12 streaming-optimistic-display） ──────────────
// 真 ApiClient 本來就逐字吐 text_delta；腳本 port 也要多段吐，e2e 才能斷言
// 「回覆是逐段長出來的」。切法是決定性純函式：句讀（，。？！；換行）切一刀，
// 連續超過 12 字沒句讀就硬切——所有段落串回去恆等於原文。

const REPLY_SPLIT_PUNCT = new Set(["，", "。", "？", "！", "；", "\n"]);
const REPLY_SPLIT_MAX = 12;

/** 把腳本回覆切成多段 text_delta 用的段落（純函式；join 後恆等於輸入）。 */
export function splitScriptedReply(reply: string): string[] {
  const segments: string[] = [];
  let current = "";
  for (const ch of reply) {
    current += ch;
    if (REPLY_SPLIT_PUNCT.has(ch) || current.length >= REPLY_SPLIT_MAX) {
      segments.push(current);
      current = "";
    }
  }
  if (current !== "") segments.push(current);
  return segments;
}

/**
 * 費用橋（僅測試模式；決策 2026-07-12 cost-chip-parameters）：
 * 腳本注入的 usage「絕對值覆寫」進真 ApiClient 的共用帳本，getSessionUsage 也委回真
 * ApiClient——所以 exceeded 由真軟上限判定，費用小燈與晶片流程走的都是正式那條路。
 * 省略（既有單元測試）時维持舊行為：回零用量、不碰任何帳本。
 */
export interface ScriptedCostBridge {
  ledger: UsageLedger;
  getSessionUsage(): SessionUsage;
}

/** 把腳本注入的累計覆寫進真帳本（只動有給的欄位；沒橋、沒注入就什麼都不做）。 */
function applyInjectedUsage(
  bridge: ScriptedCostBridge | undefined,
  usage: E2EUsageScript | undefined,
): void {
  if (bridge === undefined || usage === undefined) return;
  if (usage.totalTokens !== undefined) bridge.ledger.tokens = usage.totalTokens;
  if (usage.estimatedUSD !== undefined) bridge.ledger.usd = usage.estimatedUSD;
  if (usage.estimationFailed !== undefined) bridge.ledger.estimationFailed = usage.estimationFailed;
}

/** 預錄腳本的 ApiPort：零網路、零金鑰。turn 指標在「對話呼叫」結束時前進。 */
export function createScriptedApiPort(costBridge?: ScriptedCostBridge): ApiPort {
  let turnIndex = 0;
  // 開場靜態累計（例：一開場就超限的劇本）：建 port 時覆寫一次。
  applyInjectedUsage(costBridge, typeof window === "undefined" ? undefined : window.__jarvisE2E?.usage);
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
      if (turn.keyMissing === true) {
        // 模擬真 ApiClient 的缺金鑰路徑（丟例外、不吐事件）；輪指標前進，
        // 之後（放好金鑰）的自動續送會消耗下一輪腳本。
        turnIndex += 1;
        throw new KeyMissingError();
      }
      if (turn.signals === undefined || turn.reply === undefined) {
        yield { kind: "error", errorMessage: "e2e 腳本這一輪缺 signals 或 reply（非 keyMissing 輪必填）" };
        return;
      }
      if (turn.delayMs !== undefined) await sleep(turn.delayMs);
      yield { kind: "tool_call", toolCall: { name: "report_signals", input: turn.signals } };
      // 逐段吐字（同真 ApiClient 的逐字行為），讓 e2e 能斷言增量渲染。
      for (const segment of splitScriptedReply(turn.reply)) {
        yield { kind: "text_delta", textDelta: segment };
      }
      yield { kind: "usage", usage: SCRIPT_USAGE };
      yield { kind: "done" };
      turnIndex += 1;
      // 這一輪的腳本累計（若有）在對話呼叫收尾時生效——下輪護欄檢查與小燈刷新讀到的就是它。
      applyInjectedUsage(costBridge, turn.usageAfter);
    },
    getSessionUsage() {
      return costBridge !== undefined
        ? costBridge.getSessionUsage()
        : { totalTokens: 0, estimatedUSD: 0, exceeded: false };
    },
  };
}
