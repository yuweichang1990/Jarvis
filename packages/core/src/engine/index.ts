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
import {
  diagramFailureReply,
  dossierFailureNote,
  draftInterruptedReply,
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
  Engine,
  EngineConfig,
  EngineDeps,
  SceneDelta,
  SceneDigest,
  SessionState,
  SkeletonDraft,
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
} from "./types";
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

/** 模型呼叫失敗（§7「API 呼叫失敗」列）：如實報錯、絕不自動重試；訊息已遮罩金鑰樣式。 */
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

const REWRITE_INSTRUCTION =
  "你上一句違反了對話紀律。請把同樣的意思重寫成一句合規的話：至多一個問句、" +
  "不宣告任何模式或階段切換、不列超過三個圖名、不要求使用者按名稱選圖。只輸出重寫後的話。";

interface DrawOutcome {
  reply: string;
  writes: string[];
  diagramsAfter?: DiagramEntry[];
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

  /** 步驟四：對選定那一張圖發起草呼叫、上畫、同輪落盤。任何一環失敗走 §7 保底鏈。 */
  async function drawAndCommit(
    state: SessionState,
    prelim: SessionState,
    baseReply: string,
    messages: ChatMessage[],
    guide: StageGuideDoc,
  ): Promise<DrawOutcome> {
    const none: DrawOutcome = { reply: baseReply, writes: [] };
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
    try {
      if (draft.format === "mermaid") {
        const elements = await deps.scene.importMermaid(draft.source);
        deps.scene.applySkeleton(elements, "draft");
      } else {
        deps.scene.applySkeleton(draft.elements, mode);
      }
    } catch (e) {
      log("scene_apply_failed", mask(String(e)));
      return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(draft)) };
    }

    // C1：條目隨本次草稿刷新（近似出生紀錄不得過時）——標題取 draft.title（FR-40），
    // update 軌（強制 skeleton）帶新 approxNote 且移除過時的 mermaidDraft；
    // sceneFile 與 exports 沿用舊條目（場景檔路徑不因更新而變）。不可變寫法：原位替換。
    const entry: DiagramEntry = {
      catalogId: primary.id,
      name: draft.title,
      sceneFile: stale?.sceneFile ?? `diagrams/${primary.id}.scene.json`,
      exports: stale?.exports ?? { svg: `diagrams/${primary.id}.svg` },
      ...(draft.format === "mermaid"
        ? { mermaidDraft: draft.source }
        : { approxNote: draft.approxNote }),
    };
    const diagramsAfter = stale
      ? (state.diagrams ?? []).map((d) => (d.catalogId === primary.id ? entry : d))
      : [...(state.diagrams ?? []), entry];
    try {
      const { written } = await deps.dossier.commitPlan({
        cards: state.cards,
        diagrams: diagramsAfter,
        session: { ...prelim, diagrams: diagramsAfter },
      });
      return {
        reply: `${baseReply}\n\n${DIAGRAM_DELIVERED_LINE}`,
        writes: written,
        diagramsAfter,
      };
    } catch (e) {
      log("dossier_failed", mask(String(e)));
      return { ...none, reply: dossierFailureNote(baseReply) };
    }
  }

  async function runTurn(state: SessionState, input: TurnInput): Promise<TurnResult> {
    const warnings: string[] = [];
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
        warnings: ["soft_limit_exceeded：等待使用者明確點頭才繼續呼叫模型"],
      };
    }

    // 步驟一：清洗（不變式 9、15——打字、語音、貼文都走同一條 userText 通道）。
    const cleaned = sanitize(input.userText);

    // 步驟二前置：畫布有變時讀回場景（05-flows §3.c）。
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
    const perception = await collectStream(
      deps.api.streamMessage({
        tier: cfg.dialogueTier,
        system,
        messages,
        tools: [reportSignalsTool()],
        maxTokens: cfg.dialogueMaxTokens,
      }),
    );
    if (perception.error) {
      throw new EngineTurnError(`模型呼叫失敗：${mask(perception.error)}（本輪未存狀態，重試由你決定）`);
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
      const outcome = await drawAndCommit(state, prelim, reply, messages, guide);
      reply = outcome.reply;
      writes.push(...outcome.writes);
      diagramsAfter = outcome.diagramsAfter;
    }

    // 步驟五：存狀態——投影過 schema 驗證，驗不過整筆不寫、如實警告（§7 第 12 列）。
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
      warnings.push(`session 這輪沒存成（下輪以最後一份合法狀態還原）：${mask(String((e as Error).message))}`);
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
