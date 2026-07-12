// T-15 DialogueLoopEngine：每回合五步狀態機（清洗、感知、判斷、產圖寫卷宗、存狀態）。
// 正典：03-interfaces §3.7（介面）、§6（提示配方）、§7（錯誤與保底總表）、05-flows §3.a／§3.b。
// 引擎不直接碰 Excalidraw、金鑰、網路與檔案系統——全部走注入介面（EngineDeps）。
//
// 註：session.schema.json 已於本卡向後相容擴充（2026-07-10）——diagrams 兩形並收
// （v1 diagramInstance＋v2 DiagramEntry）、新增選填 lastSceneDigest（快照存放欄，
// 形狀權威仍是 scene-digest.schema.json）。存狀態步只寫 schema 認得的鍵（turnSteps.ts
// 的投影鍵表），寫入前整筆過 schema 驗證，驗不過整筆不寫（§7 第 12 列）。

import { NoRouteError, route, RouterRuleError } from "../router";
import { sanitize } from "../sanitize";
import { fallbackQuestion, type StageGuideDoc } from "../stageGuideCore";
import { SchemaValidationError, validate } from "../validate";
import { checkDiscipline } from "./discipline";
import { describeTurnError } from "./errorCopy";
import {
  diagramFailureReply,
  dossierFailureNote,
  draftInterruptedReply,
  drawInterruptedBeforeStartReply,
  drawInterruptedByHumanReply,
  renderFallbackTable,
} from "./fallbacks";
import { buildDraftBlocks, buildSystemBlocks } from "./promptRecipe";
import { emitDiagramTool, reportSignalsTool } from "./toolMount";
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
  DrawOutcome,
  Engine,
  EngineConfig,
  EngineDeps,
  SceneDelta,
  SceneDigest,
  SessionState,
  SkeletonDraft,
  TurnInput,
  TurnResult,
  TurnStep,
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
  TurnStep,
} from "./types";
export { describeTurnError } from "./errorCopy";
export type { TurnErrorKind } from "./errorCopy";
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

// 金鑰樣式遮罩。取代字串由命中內容自身切出前綴（"sk-ant"）再接 "-***"，
// 刻意不寫出完整前綴字面量——arch 防線 (c) 掃描 key-vault 之外的該字面量。
const KEY_MASK_RE = /sk-ant-[A-Za-z0-9_-]+/g;

function mask(text: string): string {
  return text.replace(KEY_MASK_RE, (hit) => `${hit.slice(0, 6)}-***`);
}

const DEFAULT_CONFIG: EngineConfig = {
  dialogueMaxTokens: 2048,
  draftMaxTokens: 4096,
  dialogueTier: "flagship",
  draftTier: "flagship",
};

/** 追加在成功產圖回覆後的固定交付句（05-flows §3.b 的話術）。 */
const DIAGRAM_DELIVERED_LINE = "我把剛剛聊的整理成一張圖，畫在右邊了。";

/**
 * 費用護欄三警告的機器穩定前綴（跨套件合約）：app 的 turnDriver 據此把這則警告
 * 轉成「再花約 5 美元繼續」晶片，原文永不給人看（決策 2026-07-12 cost-chip-parameters）。
 * 改這個字串等於改合約——app 側的翻譯咽喉會跟著失效，請一起改並跑兩邊測試。
 */
export const SOFT_LIMIT_WARNING_PREFIX = "soft_limit_exceeded";

const REWRITE_INSTRUCTION =
  "你上一句違反了對話紀律。請把同樣的意思重寫成一句合規的話：至多一個問句、" +
  "不宣告任何模式或階段切換、不列超過三個圖名、不要求使用者按名稱選圖。只輸出重寫後的話。";

interface DrawCommitResult {
  reply: string;
  writes: string[];
  diagramsAfter?: DiagramEntry[];
}

/**
 * C1：條目隨本次草稿刷新（近似出生紀錄不得過時）——標題取 draft.title（FR-40），
 * update 軌（強制 skeleton）帶新 approxNote 且移除過時的 mermaidDraft；
 * sceneFile 與 exports 沿用舊條目（場景檔路徑不因更新而變）。純函式、不可變寫法。
 */
function buildDiagramEntry(
  primaryId: string,
  stale: DiagramEntry | undefined,
  draft: SkeletonDraft,
): DiagramEntry {
  return {
    catalogId: primaryId,
    name: draft.title,
    sceneFile: stale?.sceneFile ?? `diagrams/${primaryId}.scene.json`,
    exports: stale?.exports ?? { svg: `diagrams/${primaryId}.svg` },
    ...(draft.format === "mermaid"
      ? { mermaidDraft: draft.source }
      : { approxNote: draft.approxNote }),
  };
}

/**
 * 回呼隔離（審查 G1-4）：onProgress／onReplyDelta 是 UI 掛的旁聽 hook，丟例外不得
 * 毀掉整輪——尤其可能發生在 commit 之後，會把已成功的一輪偽裝成失敗。這裡把兩個
 * hook 都包上 try/catch：接住例外、每輪至多記一次 progress_hook_error、照常繼續。
 */
function isolateTurnHooks(
  input: TurnInput,
  log: (event: string, detail: string) => void,
): { onProgress: (step: TurnStep) => void; onReplyDelta?: (delta: string) => void } {
  let logged = false;
  const guard = <A>(fn: ((arg: A) => void) | undefined): ((arg: A) => void) | undefined => {
    if (fn === undefined) return undefined;
    return (arg: A) => {
      try {
        fn(arg);
      } catch (e) {
        if (logged) return;
        logged = true;
        log("progress_hook_error", mask(String(e)));
      }
    };
  };
  return {
    onProgress: guard<TurnStep>(input.onProgress) ?? (() => undefined),
    onReplyDelta: guard<string>(input.onReplyDelta),
  };
}

export function createEngine(deps: EngineDeps): Engine {
  const cfg: EngineConfig = { ...DEFAULT_CONFIG, ...deps.config };
  const log = deps.log ?? (() => undefined);

  /** 圖名對照表（中文名與英文 id 都對到 catalog id），供紀律檢查的圖名去重計數。 */
  function nameMap(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const entry of deps.assets.catalog) {
      map[entry.id] = entry.id;
      map[entry.name] = entry.id;
    }
    return map;
  }

  /** 步驟二後半：紀律檢查——blocking 違規退回重寫至多一次，仍違規整輪退保底問句。 */
  async function applyDiscipline(
    reply: string,
    guide: StageGuideDoc,
    system: ReturnType<typeof buildSystemBlocks>,
    messages: ChatMessage[],
  ): Promise<string> {
    const violations = checkDiscipline(reply, nameMap());
    if (violations.length === 0) return reply;
    if (!violations.some((v) => v.blocking)) {
      log("discipline_notice", violations.map((v) => `${v.rule}：${v.detail}`).join("；"));
      return reply;
    }
    const rewriteMessages: ChatMessage[] = [
      ...messages,
      { role: "assistant", content: reply },
      { role: "user", content: REWRITE_INSTRUCTION },
    ];
    const rewritten = await collectStream(
      deps.api.streamMessage({
        tier: cfg.dialogueTier,
        system,
        messages: rewriteMessages,
        tools: [],
        maxTokens: cfg.dialogueMaxTokens,
      }),
    );
    // H3：重寫「呼叫失敗」與「內容仍違規」分開記錄——行為相同（退保底問句），訊號不同。
    if (rewritten.error) {
      log("rewrite_call_failed", `重寫呼叫本身失敗：${mask(rewritten.error)}，整輪退保底問句`);
      return fallbackQuestion(guide);
    }
    const second = rewritten.text.trim();
    if (second === "" || checkDiscipline(second, nameMap()).some((v) => v.blocking)) {
      log("discipline_fallback", "重寫仍違規，整輪退 StageGuide 保底問句（§7 第 2 列）");
      return fallbackQuestion(guide);
    }
    return second;
  }

  /**
   * 上畫（單一畫圖路徑）：mermaid 先解析成骨架（importMermaid 只解析不畫）再統一走
   * applySkeleton，兩軌各恰好上畫一次；等分批畫圖 settle 後才回報結果。
   */
  async function paintDraft(
    draft: SkeletonDraft,
    mode: "draft" | "update",
    catalogId: string,
  ): Promise<DrawOutcome> {
    if (draft.format === "mermaid") {
      const elements = await deps.scene.importMermaid(draft.source, catalogId);
      return deps.scene.applySkeleton(elements, "draft");
    }
    return deps.scene.applySkeleton(draft.elements, mode);
  }

  /** 步驟四：對選定那一張圖發起草呼叫、上畫、同輪落盤。任何一環失敗走 §7 保底鏈。 */
  async function drawAndCommit(
    state: SessionState,
    prelim: SessionState,
    baseReply: string,
    messages: ChatMessage[],
    guide: StageGuideDoc,
  ): Promise<DrawCommitResult> {
    const none: DrawCommitResult = { reply: baseReply, writes: [] };
    let primary;
    try {
      primary = route(
        { phase: prelim.phase, intentCategory: prelim.intentCategory, axisMaturity: prelim.axisMaturity },
        deps.assets.rules,
        deps.assets.catalog,
      ).primary;
    } catch (e) {
      if (e instanceof NoRouteError) log("no_route", mask(String(e.message)));
      else if (e instanceof RouterRuleError || e instanceof SchemaValidationError) {
        log("router_error", mask(String((e as Error).message)));
      } else throw e;
      return none;
    }

    const stale = (state.diagrams ?? []).find((d) => d.catalogId === primary.id);
    // M3 防禦性檢查：port 有提供 sceneExists 且場景檔已不在 → 條目失效，改走 draft 軌重畫；
    // port 未提供則信任卷宗條目（信任邊界：session 與場景檔同屬卷宗，一致性由
    // DossierWriter 兩階段落盤保證）。
    let existing = stale;
    if (stale && deps.scene.sceneExists && !deps.scene.sceneExists(stale.sceneFile)) {
      log("scene_missing_redraw", `${stale.sceneFile} 不存在，條目視為新圖走 draft 軌重畫`);
      existing = undefined;
    }
    const mode: "draft" | "update" = existing ? "update" : "draft";
    const guideText = await deps.assets.diagramGuide(primary.id);
    // M4 已知風險註記：起草呼叫沿用完整對話歷史（messages），模型草稿離題（畫成別張圖的
    // 內容）屬內容品質風險，不加後製圖名檢查——由 T-16 golden set 驗收層把關。
    const collected = await collectStream(
      deps.api.streamMessage({
        tier: cfg.draftTier,
        system: buildDraftBlocks(guide, state, guideText, mode),
        messages,
        tools: [emitDiagramTool()],
        maxTokens: cfg.draftMaxTokens,
      }),
    );
    if (collected.error) {
      log("draft_interrupted", mask(collected.error));
      return { ...none, reply: draftInterruptedReply(baseReply) };
    }
    const call = collected.toolCalls.find((t) => t.name === "emit_diagram");
    let draft: SkeletonDraft;
    try {
      draft = validate<SkeletonDraft>(call?.input ?? null, "skeleton-draft");
    } catch (e) {
      log("draft_invalid", mask(String((e as Error).message)));
      return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(call?.input)) };
    }
    if (mode === "update" && draft.format !== "skeleton") {
      log("draft_invalid", "跨輪更新必須走帶語意鍵的 skeleton 路徑（ADR-12 軌二）");
      return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(draft)) };
    }
    // 等上畫 settle（分批時含全部批次或讓路點）後才刷新條目與落盤——畫布先定，卷宗才記。
    let outcome: DrawOutcome;
    try {
      outcome = await paintDraft(draft, mode, primary.id);
    } catch (e) {
      log("scene_apply_failed", mask(String(e)));
      return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(draft)) };
    }
    // 人動筆讓路（interrupted）：照樣落盤——分批的每一拍都是合法場景，畫布是真相源；
    // 對話如實補一句「畫到第幾段停了」（docs/decisions/2026-07-12-sceneport-async-batch-draw.md）。
    return commitOutcome(state, prelim, baseReply, draft, primary.id, stale, outcome);
  }

  /** 步驟四後半：組回覆句、刷新條目、同輪落盤（畫布已定，卷宗才記）。 */
  async function commitOutcome(
    state: SessionState,
    prelim: SessionState,
    baseReply: string,
    draft: SkeletonDraft,
    primaryId: string,
    stale: DiagramEntry | undefined,
    outcome: DrawOutcome,
  ): Promise<DrawCommitResult> {
    const none: DrawCommitResult = { reply: baseReply, writes: [] };
    // 0 批中斷（審查 G1-3）：讓路發生在第一批上畫之前，畫布上根本沒有這張圖——
    // 條目不記、整批不 commit（fail-closed），對話誠實說還沒畫上、不帶交付句。
    if (outcome.status === "interrupted" && outcome.drawnBatches === 0) {
      log("draw_interrupted_by_human", "分批上畫在第一批之前就讓路，畫布上沒有這張圖，卷宗不記條目");
      return { ...none, reply: drawInterruptedBeforeStartReply(baseReply) };
    }
    const deliveredReply =
      outcome.status === "interrupted"
        ? drawInterruptedByHumanReply(baseReply, outcome.drawnBatches, outcome.totalBatches)
        : `${baseReply}\n\n${DIAGRAM_DELIVERED_LINE}`;
    // 審查 G1-2：這裡只記「讓路」這個事實；「照實入卷」是 commit 的結果，
    // 等 commit 成功後另記一條 draw_interrupted_committed，不在落盤前預言成功。
    if (outcome.status === "interrupted") {
      log(
        "draw_interrupted_by_human",
        `分批上畫在第 ${outcome.drawnBatches}／${outcome.totalBatches} 段讓路`,
      );
    }
    const entry = buildDiagramEntry(primaryId, stale, draft);
    const diagramsAfter = stale
      ? (state.diagrams ?? []).map((d) => (d.catalogId === primaryId ? entry : d))
      : [...(state.diagrams ?? []), entry];
    try {
      const { written } = await deps.dossier.commitPlan({
        cards: state.cards,
        diagrams: diagramsAfter,
        session: { ...prelim, diagrams: diagramsAfter },
      });
      if (outcome.status === "interrupted") {
        log("draw_interrupted_committed", "中斷當下的畫布照實入卷");
      }
      return {
        reply: deliveredReply,
        writes: written,
        diagramsAfter,
      };
    } catch (e) {
      // 審查 G1-2：沒記成的提醒「包在」已組好的回覆外——中斷輪的停手句（畫到第幾段）
      // 與完成輪的交付句都保留（那張圖真的在畫布上），只是卷宗這輪沒記成。
      log("dossier_failed", mask(String(e)));
      return { ...none, reply: dossierFailureNote(deliveredReply) };
    }
  }

  async function runTurn(state: SessionState, input: TurnInput): Promise<TurnResult> {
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
    const guide = (await deps.guides.loadGuide(state.phase)) as StageGuideDoc;
    const system = buildSystemBlocks(guide, {
      state,
      challengePermitted: consent.permitted,
      userTextFlags: cleaned.flags,
      scene: digest ? { digest, delta } : undefined,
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
      }),
      hooks.onReplyDelta,
    );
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
      reply = await applyDiscipline(perception.text, guide, system, messages);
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
    hooks.onProgress("gate");
    const prelim: SessionState = {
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
    if (valid && a.problemAndAudience >= MATURITY_GATE && a.userFlow >= MATURITY_GATE && a.businessValue >= MATURITY_GATE) {
      // "draw" 只在真的進產圖步才發——不產圖的回合膠囊在門檻步之後直接收起，不假裝畫圖。
      hooks.onProgress("draw");
      const outcome = await drawAndCommit(state, prelim, reply, messages, guide);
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
    };
  }

  return { runTurn };
}
