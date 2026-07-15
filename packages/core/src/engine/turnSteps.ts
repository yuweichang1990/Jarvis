// T-15 runTurn 的分步輔助：事件流收集、質詰閘門評估、訊號抽取與 session 投影。
// 全部是值進值出的小函式，供 index.ts 的五步狀態機組裝。

import { GateError, shouldChallenge } from "../challengeGate";
import { validate } from "../validate";
import type { TurnErrorKind } from "./errorCopy";
import type {
  EngineStreamEvent,
  PerceptionSignal,
  SessionState,
} from "./types";

// ── 事件流收集 ────────────────────────────────────────────────────────────

export interface CollectedStream {
  text: string;
  toolCalls: { name: string; input: unknown }[];
  error?: string;
  /** 失敗分類隨 error 事件帶出，供錯誤白話層選模板；沒帶就交給翻譯層 fail-closed。 */
  errorKind?: TurnErrorKind;
}

/**
 * 把一次串流收乾：文字增量串接、工具呼叫收集、error 事件連同分類如實帶出（不吞錯）。
 * 選填 sink（決策 2026-07-12 streaming-optimistic-display）：每段文字增量「先轉送、
 * 再累積」——有沒有接 sink，回傳值完全相同（sink 只旁聽，不改變收乾結果）。
 * 選填 signal（D1 真取消）：一旦中止就停止收流——已在途的事件不再進處理、下一個
 * 事件不再拉（迴圈 break 會順手關掉上游 generator，app 層的入帳 finally 照常執行）；
 * 中止後該不該收手是呼叫端的事（各步邊界用 throwIfAborted 拍板）。
 */
export async function collectStream(
  stream: AsyncIterable<EngineStreamEvent>,
  sink?: (delta: string) => void,
  signal?: AbortSignal,
): Promise<CollectedStream> {
  let text = "";
  const toolCalls: { name: string; input: unknown }[] = [];
  let error: string | undefined;
  let errorKind: TurnErrorKind | undefined;
  for await (const e of stream) {
    if (signal?.aborted) break; // 中止後：已在途的事件不再進入處理
    if (e.kind === "text_delta") {
      const delta = e.textDelta ?? "";
      if (delta !== "") sink?.(delta);
      text += delta;
    } else if (e.kind === "tool_call" && e.toolCall) toolCalls.push(e.toolCall);
    else if (e.kind === "error") {
      error = e.errorMessage ?? "未知錯誤";
      errorKind = e.errorKind;
    }
    if (signal?.aborted) break; // 中止發生在處理中（例如 sink 內）：不再拉下一個事件
  }
  return { text, toolCalls, error, errorKind };
}

// ── 質詰閘門（步驟三檢查點） ───────────────────────────────────────────────

/** 模型每輪選填自報的張力（report_signals 的 tension 欄，2026-07-10 審查追補）。 */
export interface TensionReport {
  severity: "low" | "medium" | "high";
  statement: string;
}

export interface ConsentAssessment {
  /** 本輪提示的「質詰許可」行：概括同意成立且無未回應質詰才放行。 */
  permitted: boolean;
  /** 撤銷候選：輪始仍有未回應質詰（是否真撤銷要看本輪 challengeAnswered，見 index.ts）。 */
  revokeCandidate: boolean;
}

export function assessConsent(state: SessionState): ConsentAssessment {
  const pending = (state.challenges ?? []).some((c) => !c.answered);
  const consent = state.challengeConsent === true;
  return { permitted: consent && !pending, revokeCandidate: consent && pending };
}

/**
 * 閘門拍板：tension 交既有 shouldChallenge 判定。"issue"＝放行（記入 state）、
 * "suppress"＝不放行；GateError 一律往保守退（§7 第 3 列，防禦性保留——tension 的
 * severity 已過白名單，理論上不會到達該分支）。
 */
export function gateTension(
  tension: TensionReport,
): { verdict: "issue" | "suppress"; reason: string } {
  try {
    const decision = shouldChallenge(tension.severity, false);
    return decision.challenge
      ? { verdict: "issue", reason: decision.reason }
      : { verdict: "suppress", reason: decision.reason };
  } catch (e) {
    if (!(e instanceof GateError)) throw e;
    return { verdict: "suppress", reason: `GateError（保守退）：${e.message}` };
  }
}

const TENSION_SEVERITIES = new Set(["low", "medium", "high"]);
const TENSION_STATEMENT_MAX = 200;

/** tension 的決定性形狀檢查：不合格回 undefined（呼叫端記 log、當沒報過）。 */
export function parseTension(raw: unknown): TensionReport | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const t = raw as Record<string, unknown>;
  if (typeof t.severity !== "string" || !TENSION_SEVERITIES.has(t.severity)) return undefined;
  if (typeof t.statement !== "string" || t.statement.length === 0) return undefined;
  if (t.statement.length > TENSION_STATEMENT_MAX) return undefined;
  return { severity: t.severity as TensionReport["severity"], statement: t.statement };
}

// ── 感知訊號抽取（步驟二收尾） ─────────────────────────────────────────────

export interface SignalExtraction {
  signal: PerceptionSignal;
  valid: boolean;
  /** 模型自報的張力（形狀已驗）；tensionInvalid 表示有報但形狀不合、已被忽略。 */
  tension?: TensionReport;
  tensionInvalid: boolean;
  /** 模型回報使用者本輪正面回應了上一條質詰。非布林值一律忽略（保守）。 */
  challengeAnswered: boolean;
}

/**
 * 從工具呼叫抽 report_signals：tension／challengeAnswered 是傳輸層選填欄（不落 session），
 * 先剝離再把其餘欄位過 session schema——三件套驗不過就不猜訊號、沿用舊值（§7 第 1 列）。
 */
export function extractSignal(
  toolCalls: { name: string; input: unknown }[],
  prior: SessionState,
): SignalExtraction {
  const priorSignal: PerceptionSignal = {
    phase: prior.phase,
    intentCategory: prior.intentCategory,
    axisMaturity: prior.axisMaturity,
  };
  const none: SignalExtraction = {
    signal: priorSignal,
    valid: false,
    tensionInvalid: false,
    challengeAnswered: false,
  };
  const call = toolCalls.find((t) => t.name === "report_signals");
  if (!call || call.input === null || typeof call.input !== "object") return none;

  const { tension: rawTension, challengeAnswered: rawAnswered, ...rest } =
    call.input as Record<string, unknown>;
  const tension = rawTension === undefined ? undefined : parseTension(rawTension);
  const tensionInvalid = rawTension !== undefined && tension === undefined;
  const challengeAnswered = rawAnswered === true;

  try {
    const v = validate<Record<string, unknown>>(rest, "session");
    return {
      signal: {
        phase: v.phase as PerceptionSignal["phase"],
        intentCategory: v.intentCategory as PerceptionSignal["intentCategory"],
        axisMaturity: v.axisMaturity as PerceptionSignal["axisMaturity"],
      },
      valid: true,
      tension,
      tensionInvalid,
      challengeAnswered,
    };
  } catch {
    return { ...none, tensionInvalid };
  }
}

// ── session 投影（步驟五） ────────────────────────────────────────────────

/**
 * session.schema.json 的欄位集合（寫入側的顯式契約：只寫 schema 認得的鍵，
 * 未列鍵一律不落盤——schema 加欄時這份鍵表要同步加）。
 */
const SESSION_PROJECTION_KEYS = [
  "phase",
  "intentCategory",
  "lastUserIntent",
  "axisMaturity",
  "turnSignals",
  "dossier",
  "challengeConsent",
  "contradictions",
  "cards",
  "diagrams",
  "challenges",
  "lastSceneDigest",
] as const;

export function sessionProjection(state: SessionState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SESSION_PROJECTION_KEYS) {
    const value = state[key as keyof SessionState];
    if (value !== undefined) out[key] = value;
  }
  return out;
}
