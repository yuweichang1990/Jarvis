// T-15 DialogueLoopEngine：每回合五步狀態機（清洗、感知、判斷、產圖寫卷宗、存狀態）。
// 正典：03-interfaces §3.7（介面）、§6（提示配方）、§7（錯誤與保底總表）、05-flows §3.a／§3.b。
// 引擎不直接碰 Excalidraw、金鑰、網路與檔案系統——全部走注入介面（EngineDeps）。
//
// 2026-07-15 拆檔（D2）：本檔保留三個角色——對外匯出的唯一門面（barrel）、createEngine
// 組裝點、五步主流程 runTurn（清洗呼叫點所在，no-bypass 防線登記於此檔，見
// tools/arch-guardrails/sanitizeEntries.ts）。其餘職責各自成檔：產圖鏈在 drawCommit.ts、
// 紀律重寫在 disciplineRewrite.ts、回呼隔離在 turnHooks.ts、共用脈絡（deps／cfg／log
// 的注入包）與金鑰遮罩在 engineContext.ts。
//
// 註：session.schema.json 已於本卡向後相容擴充（2026-07-10）——diagrams 兩形並收
// （v1 diagramInstance＋v2 DiagramEntry）、新增選填 lastSceneDigest（快照存放欄，
// 形狀權威仍是 scene-digest.schema.json）。存狀態步只寫 schema 認得的鍵（turnSteps.ts
// 的投影鍵表），寫入前整筆過 schema 驗證，驗不過整筆不寫（§7 第 12 列）。

import { sanitize } from "../sanitize";
import { fallbackQuestion, type StageGuideDoc } from "../stageGuideCore";
import { validate } from "../validate";
import { throwIfAborted } from "./abort";
import { applyDiscipline } from "./disciplineRewrite";
import { drawAndCommit } from "./drawCommit";
import { isDumpInput, markSkippedAxes } from "./fastLane";
import { mask, type EngineContext } from "./engineContext";
import { describeTurnError } from "./errorCopy";
import { buildSystemBlocks } from "./promptRecipe";
import { reportSignalsTool } from "./toolMount";
import { isolateTurnHooks } from "./turnHooks";
import {
  assessConsent,
  collectStream,
  extractSignal,
  gateTension,
  sessionProjection,
} from "./turnSteps";
import { MATURITY_GATE } from "./types";
import type {
  ChatMessage,
  DiagramEntry,
  Engine,
  EngineConfig,
  EngineDeps,
  SceneDelta,
  SceneDigest,
  SessionState,
  TurnInput,
  TurnResult,
} from "./types";

// 顯式具名匯出（不 export *）：Card／DiagramEntry／CatalogEntry 等共用型別由
// dossier 與 router 的匯出為唯一來源，這裡不重複輸出（避免套件 barrel 撞名 TS2308）。
export { MATURITY_GATE } from "./types";
export type {
  ApiPort,
  AssetsPort,
  ChatMessage,
  DossierPort,
  DrawOutcome,
  Engine,
  EngineConfig,
  EngineDeps,
  EngineDossierPlan,
  EngineStreamEvent,
  EngineStreamRequest,
  GuidePort,
  LegendItem,
  ModelTier,
  SceneDelta,
  SceneDigest,
  ScenePort,
  SessionState,
  SkeletonDraft,
  SkeletonElement,
  SystemBlock,
  ToolDefinition,
  TurnInput,
  TurnResult,
  TurnSignalRecord,
  TurnStep,
} from "./types";
export { describeTurnError } from "./errorCopy";
export type { TurnErrorKind } from "./errorCopy";
export { throwIfAborted, TurnAbortedError } from "./abort";
export { checkDiscipline } from "./discipline";
export type { DisciplineViolation } from "./disciplineTypes";
export {
  buildDraftBlocks,
  buildSystemBlocks,
  renderStateSummary,
  screenshotAllowed,
} from "./promptRecipe";
export { emitDiagramTool, reportSignalsTool } from "./toolMount";
export { PERSONA_BLOCK } from "./persona";
// F3 熟手快車道：傾倒偵測與話術常數（app 的雙鍵、命令面板與測試取用同一單一來源）。
export {
  AXIS_LABELS,
  DUMP_MIN_LINES,
  DUMP_MULTILINE_MIN_CHARS,
  DUMP_SINGLE_MIN_CHARS,
  DUMP_TABLE_OPENING,
  isDumpInput,
  markSkippedAxes,
  PARKED_PAUSE_LINE,
  skippedAxisNote,
} from "./fastLane";
// F3b「先別畫」：app 的停車動作要自行投影並存 session，投影鍵表沿用引擎同一份。
export { sessionProjection } from "./turnSteps";

/**
 * 模型呼叫失敗（§7「API 呼叫失敗」列）：絕不自動重試。訊息是錯誤白話層的固定模板
 * （errorCopy.ts），原文（遮罩金鑰樣式後）進 log 通道的 api_error 事件，不進對話。
 */
export class EngineTurnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineTurnError";
  }
}

const DEFAULT_CONFIG: EngineConfig = {
  dialogueMaxTokens: 2048,
  draftMaxTokens: 4096,
  dialogueTier: "flagship",
  draftTier: "flagship",
};

/**
 * 費用護欄三警告的機器穩定前綴（跨套件合約）：app 的 turnDriver 據此把這則警告
 * 轉成「再花約 5 美元繼續」晶片，原文永不給人看（決策 2026-07-12 cost-chip-parameters）。
 * 改這個字串等於改合約——app 側的翻譯咽喉會跟著失效，請一起改並跑兩邊測試。
 */
export const SOFT_LIMIT_WARNING_PREFIX = "soft_limit_exceeded";

export function createEngine(deps: EngineDeps): Engine {
  const ctx: EngineContext = {
    deps,
    cfg: { ...DEFAULT_CONFIG, ...deps.config },
    log: deps.log ?? (() => undefined),
  };
  return {
    runTurn: (state: SessionState, input: TurnInput) => runTurn(ctx, state, input),
  };
}

/** 五步主流程。閉包捕捉改為顯式傳入 EngineContext（D2 拆檔），行為與拆前相同。 */
async function runTurn(
  ctx: EngineContext,
  state: SessionState,
  input: TurnInput,
): Promise<TurnResult> {
  const { deps, cfg, log } = ctx;
  // D1 真取消：進門先看哨（使用者已喊停就一個呼叫都不發）；之後每跨過一次
  // 模型呼叫邊界再看一次。中止＝使用者意圖、不是失敗——丟 TurnAbortedError，
  // 呼叫端安靜收尾；本輪不存狀態，已收 token 由 app 層 ApiClient 照實入帳。
  throwIfAborted(input.signal);
  const warnings: string[] = [];
  // G1-4 回呼隔離：UI 掛的 hook 丟例外不得毀掉整輪（接住、記一次、繼續）。
  const hooks = isolateTurnHooks(input, log);
  const priorSignal = {
    phase: state.phase,
    intentCategory: state.intentCategory,
    axisMaturity: state.axisMaturity,
  };

  // 費用護欄三：單場軟上限超過——先問再續，本輪不發任何模型呼叫（§7 第 9 列）。
  const usage = deps.api.getSessionUsage();
  if (usage.exceeded) {
    return {
      reply: `這場已經花了約 ${usage.estimatedUSD.toFixed(2)} 美元，到了單場提醒上限。要繼續嗎？`,
      signal: priorSignal,
      dossierWrites: [],
      warnings: [`${SOFT_LIMIT_WARNING_PREFIX}：等待使用者明確點頭才繼續呼叫模型`],
    };
  }

  // 步驟一：清洗（不變式 9、15——打字、語音、貼文都走同一條 userText 通道）。
  // 五步進度（決策 2026-07-12 streaming-optimistic-display）：每跨一步邊界通知一次；
  // 上面的軟上限攔停輪已經 return，整輪一步都不報（引擎沒踏進任何一步）。
  hooks.onProgress("sanitize");
  const cleaned = sanitize(input.userText);

  // 步驟二前置：畫布有變時讀回場景（05-flows §3.c）。
  hooks.onProgress("perceive");
  let digest: SceneDigest | undefined;
  let delta: SceneDelta | undefined;
  if (input.canvasChanged) {
    digest = deps.scene.readScene();
    delta = state.lastSceneDigest ? deps.scene.diffScene(state.lastSceneDigest, digest) : undefined;
  }

  // 步驟三前置：質詰許可行——概括同意成立且無未回應質詰才放行（H2 兩層模型的提示側；
  // 是否真撤銷同意要等本輪 challengeAnswered 解析後定案）。
  const consent = assessConsent(state);

  // 步驟二：感知呼叫（report_signals 每輪必掛）。
  // F3a 傾倒偵測（決定性純函式）：一口氣倒一整段的輪，提示配方多一塊傾倒指引；
  // F3b「先別畫」後的下一輪（input.parkedPause）多一塊「剛那張圖先放著」情境塊。
  const guide = (await deps.guides.loadGuide(state.phase)) as StageGuideDoc;
  const system = buildSystemBlocks(guide, {
    state,
    challengePermitted: consent.permitted,
    userTextFlags: cleaned.flags,
    scene: digest ? { digest, delta } : undefined,
    dumpMode: isDumpInput(cleaned.text),
    parkedPause: input.parkedPause === true,
  });
  const messages: ChatMessage[] = [...(input.history ?? []), { role: "user", content: cleaned.text }];
  // 逐字外流「只」接在感知呼叫上（樂觀顯示）：起草（drawAndCommit）與紀律重寫
  // （applyDiscipline）各自的 collectStream 都不掛 sink，內部文字一個字都不外流。
  const perception = await collectStream(
    deps.api.streamMessage({
      tier: cfg.dialogueTier,
      system,
      messages,
      tools: [reportSignalsTool()],
      maxTokens: cfg.dialogueMaxTokens,
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    }),
    hooks.onReplyDelta,
    input.signal,
  );
  // 中止先於錯誤判定：喊停的輪即使殘流帶著 error 事件，也照使用者意圖收手。
  throwIfAborted(input.signal);
  if (perception.error) {
    // 錯誤白話層：原文（遮罩金鑰）進日誌，對話只給分類對應的白話模板；本輪未存狀態，
    // 重試由人決定（絕不自動重試）。
    log("api_error", mask(perception.error));
    throw new EngineTurnError(describeTurnError(perception.errorKind));
  }

  const { signal, valid, tension, tensionInvalid, challengeAnswered } = extractSignal(
    perception.toolCalls,
    state,
  );
  if (tensionInvalid) {
    log("tension_invalid", "tension 形狀不合（severity 白名單或 statement 長度），本輪忽略");
  }
  let reply: string;
  if (!valid) {
    log("perception_fallback", "感知訊號缺失或驗不過 schema：不猜訊號，退 StageGuide 保底問句");
    reply = fallbackQuestion(guide);
  } else {
    reply = await applyDiscipline(ctx, perception.text, guide, system, messages, input.signal);
  }

  // 質詰生命週期定案（H2 兩層模型的決定性側）：
  // 1) 模型回報使用者正面回應 → 最新未回應條標 answered；2) 已讀不回（輪始有未回應
  // 且本輪仍無回應）→ 撤銷概括同意；3) 本輪自報 tension 且許可成立 → 閘門拍板，
  // 放行即記入 state（statement 只入 session、不回餵提示原文，避免自我放大）。
  let challenges = state.challenges ?? [];
  if (challengeAnswered) {
    const idx = challenges.map((c) => c.answered).lastIndexOf(false);
    if (idx >= 0) challenges = challenges.map((c, i) => (i === idx ? { ...c, answered: true } : c));
  }
  const revoke = consent.revokeCandidate && !challengeAnswered;
  if (revoke) log("challenge_consent_revoked", "輪始有未回應質詰且本輪未獲正面回應，撤銷概括同意");
  if (valid && tension && consent.permitted) {
    const gated = gateTension(tension);
    if (gated.verdict === "issue") {
      challenges = [
        ...challenges,
        { angle: tension.statement, severity: tension.severity, answered: false },
      ];
    } else {
      log("challenge_suppressed", gated.reason);
    }
  }

  // 步驟三＋四：三軸皆達門檻才產圖（FR-8）；路由選圖在 LLM 之外（ADR-1）。
  // F3b「就畫」（forceDraw）：跳過門檻判斷、直接以當前訊號查表選圖；未達標的軸
  // 在落盤前標成推測（markSkippedAxes——「代填必標推測」不變式的快車道落點）。
  // 感知訊號驗不過（!valid）時 forceDraw 也不畫：不猜訊號，fail-closed。
  hooks.onProgress("gate");
  let prelim: SessionState = {
    ...state,
    phase: signal.phase,
    intentCategory: signal.intentCategory,
    axisMaturity: signal.axisMaturity,
    lastUserIntent: cleaned.text.slice(0, 200),
    challengeConsent: revoke ? false : state.challengeConsent,
    challenges:
      state.challenges === undefined && challenges.length === 0 ? undefined : challenges,
  };
  const writes: string[] = [];
  let diagramsAfter: DiagramEntry[] | undefined;
  const a = signal.axisMaturity;
  const forced = input.forceDraw === true;
  const gatePassed =
    a.problemAndAudience >= MATURITY_GATE &&
    a.userFlow >= MATURITY_GATE &&
    a.businessValue >= MATURITY_GATE;
  if (valid && (gatePassed || forced)) {
    if (forced && !gatePassed) {
      prelim = { ...prelim, cards: markSkippedAxes(prelim.cards, a, MATURITY_GATE) };
      log("force_draw_gate_skipped", "「就畫」跳過門檻，未達標的軸已標成推測");
    }
    // "draw" 只在真的進產圖步才發——不產圖的回合膠囊在門檻步之後直接收起，不假裝畫圖。
    hooks.onProgress("draw");
    const outcome = await drawAndCommit(
      ctx, state, prelim, reply, messages, guide, input.signal, forced,
    );
    reply = outcome.reply;
    writes.push(...outcome.writes);
    diagramsAfter = outcome.diagramsAfter;
  }

  // 步驟五：存狀態——投影過 schema 驗證，驗不過整筆不寫、如實警告（§7 第 12 列）。
  hooks.onProgress("save");
  const newState: SessionState = {
    ...prelim,
    diagrams: diagramsAfter ?? state.diagrams,
    lastSceneDigest: digest ?? state.lastSceneDigest,
  };
  const projection = sessionProjection(newState);
  try {
    validate(projection, "session");
    const saved = await deps.dossier.saveSession(projection, digest);
    writes.push(...saved.written);
  } catch (e) {
    // 錯誤白話層：警告用固定白話句，ajv 等原文（遮罩金鑰）只進日誌。
    log("session_save_failed", mask(String((e as Error).message)));
    warnings.push("這一輪的進度沒存成，下一輪會從上次存好的地方接續。");
  }

  return {
    reply,
    signal,
    dossierWrites: writes,
    warnings: warnings.length > 0 ? warnings : undefined,
    // F3b：本輪剛交付一張圖（草稿上畫且條目落盤）才帶 true——「先別畫」鍵據此亮起。
    ...(diagramsAfter !== undefined ? { diagramDelivered: true } : {}),
  };
}
