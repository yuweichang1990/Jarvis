// 步驟四整條產圖鏈：路由選圖（LLM 之外，ADR-1）→ 起草呼叫 → 上畫（單一畫圖路徑）
// → 刷新條目與同輪落盤；任何一環失敗走 §7 保底鏈。從 index.ts 純搬移，行為不變。

import { NoRouteError, route, RouterRuleError } from "../router";
import type { StageGuideDoc } from "../stageGuideCore";
import { SchemaValidationError, validate } from "../validate";
import { throwIfAborted } from "./abort";
import { mask, type EngineContext } from "./engineContext";
import {
  diagramFailureReply,
  dossierFailureNote,
  draftInterruptedReply,
  drawInterruptedBeforeStartReply,
  drawInterruptedByHumanReply,
  noRouteForcedReply,
  renderFallbackTable,
} from "./fallbacks";
import { buildDraftBlocks } from "./promptRecipe";
import { emitDiagramTool } from "./toolMount";
import { collectStream } from "./turnSteps";
import type {
  ChatMessage,
  DiagramEntry,
  DrawOutcome,
  SessionState,
  SkeletonDraft,
} from "./types";

/** 追加在成功產圖回覆後的固定交付句（05-flows §3.b 的話術）。 */
const DIAGRAM_DELIVERED_LINE = "我把剛剛聊的整理成一張圖，畫在右邊了。";

export interface DrawCommitResult {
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
 * 上畫（單一畫圖路徑）：mermaid 先解析成骨架（importMermaid 只解析不畫）再統一走
 * applySkeleton，兩軌各恰好上畫一次；等分批畫圖 settle 後才回報結果。
 */
async function paintDraft(
  ctx: EngineContext,
  draft: SkeletonDraft,
  mode: "draft" | "update",
  catalogId: string,
): Promise<DrawOutcome> {
  if (draft.format === "mermaid") {
    const elements = await ctx.deps.scene.importMermaid(draft.source, catalogId);
    return ctx.deps.scene.applySkeleton(elements, "draft");
  }
  return ctx.deps.scene.applySkeleton(draft.elements, mode);
}

/**
 * 步驟四：對選定那一張圖發起草呼叫、上畫、同輪落盤。任何一環失敗走 §7 保底鏈。
 * 選填 signal（D1 真取消）：起草呼叫帶著它直達 SDK；收流後一中止就收手（不上畫、
 * 不落盤——使用者喊停後不能再冒出半張圖）。一旦真的開畫（paintDraft 起跑），
 * 之後就不再看哨：畫布上已有的東西照舊「畫布是真相源」原則走完落盤，不半途蒸發。
 * 選填 forced（F3b「就畫」）：路由查無命中時改走誠實保底句（使用者明確要圖，
 * 不能無聲跳過）；其餘流程與一般輪完全相同——仍是查表選圖，ADR-1 不破。
 */
export async function drawAndCommit(
  ctx: EngineContext,
  state: SessionState,
  prelim: SessionState,
  baseReply: string,
  messages: ChatMessage[],
  guide: StageGuideDoc,
  signal?: AbortSignal,
  forced = false,
): Promise<DrawCommitResult> {
  throwIfAborted(signal); // 進門看哨：喊停後一個起草請求都不發
  const none: DrawCommitResult = { reply: baseReply, writes: [] };
  let primary;
  try {
    primary = route(
      { phase: prelim.phase, intentCategory: prelim.intentCategory, axisMaturity: prelim.axisMaturity },
      ctx.deps.assets.rules,
      ctx.deps.assets.catalog,
    ).primary;
  } catch (e) {
    if (e instanceof NoRouteError) {
      ctx.log("no_route", mask(String(e.message)));
      // 「就畫」輪：誠實說選不出圖；一般輪沿用既有行為（只記日誌、回覆不加話）。
      return forced ? { ...none, reply: noRouteForcedReply(baseReply) } : none;
    }
    if (e instanceof RouterRuleError || e instanceof SchemaValidationError) {
      ctx.log("router_error", mask(String((e as Error).message)));
    } else throw e;
    return none;
  }

  const stale = (state.diagrams ?? []).find((d) => d.catalogId === primary.id);
  // M3 防禦性檢查：port 有提供 sceneExists 且場景檔已不在 → 條目失效，改走 draft 軌重畫；
  // port 未提供則信任卷宗條目（信任邊界：session 與場景檔同屬卷宗，一致性由
  // DossierWriter 兩階段落盤保證）。
  let existing = stale;
  if (stale && ctx.deps.scene.sceneExists && !ctx.deps.scene.sceneExists(stale.sceneFile)) {
    ctx.log("scene_missing_redraw", `${stale.sceneFile} 不存在，條目視為新圖走 draft 軌重畫`);
    existing = undefined;
  }
  const mode: "draft" | "update" = existing ? "update" : "draft";
  const guideText = await ctx.deps.assets.diagramGuide(primary.id);
  // M4 已知風險註記：起草呼叫沿用完整對話歷史（messages），模型草稿離題（畫成別張圖的
  // 內容）屬內容品質風險，不加後製圖名檢查——由 T-16 golden set 驗收層把關。
  const collected = await collectStream(
    ctx.deps.api.streamMessage({
      tier: ctx.cfg.draftTier,
      system: buildDraftBlocks(guide, state, guideText, mode),
      messages,
      tools: [emitDiagramTool()],
      maxTokens: ctx.cfg.draftMaxTokens,
      ...(signal !== undefined ? { signal } : {}),
    }),
    undefined,
    signal,
  );
  // 中止先於一切判定（D1）：喊停就收手——之後的驗證、上畫、落盤全都不做。
  throwIfAborted(signal);
  if (collected.error) {
    ctx.log("draft_interrupted", mask(collected.error));
    return { ...none, reply: draftInterruptedReply(baseReply) };
  }
  const call = collected.toolCalls.find((t) => t.name === "emit_diagram");
  let draft: SkeletonDraft;
  try {
    draft = validate<SkeletonDraft>(call?.input ?? null, "skeleton-draft");
  } catch (e) {
    ctx.log("draft_invalid", mask(String((e as Error).message)));
    return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(call?.input)) };
  }
  if (mode === "update" && draft.format !== "skeleton") {
    ctx.log("draft_invalid", "跨輪更新必須走帶語意鍵的 skeleton 路徑（ADR-12 軌二）");
    return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(draft)) };
  }
  // 等上畫 settle（分批時含全部批次或讓路點）後才刷新條目與落盤——畫布先定，卷宗才記。
  let outcome: DrawOutcome;
  try {
    outcome = await paintDraft(ctx, draft, mode, primary.id);
  } catch (e) {
    ctx.log("scene_apply_failed", mask(String(e)));
    return { ...none, reply: diagramFailureReply(baseReply, renderFallbackTable(draft)) };
  }
  // 人動筆讓路（interrupted）：照樣落盤——分批的每一拍都是合法場景，畫布是真相源；
  // 對話如實補一句「畫到第幾段停了」（docs/decisions/2026-07-12-sceneport-async-batch-draw.md）。
  return commitOutcome(ctx, state, prelim, baseReply, draft, primary.id, stale, outcome);
}

/** 步驟四後半：組回覆句、刷新條目、同輪落盤（畫布已定，卷宗才記）。 */
async function commitOutcome(
  ctx: EngineContext,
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
    ctx.log("draw_interrupted_by_human", "分批上畫在第一批之前就讓路，畫布上沒有這張圖，卷宗不記條目");
    return { ...none, reply: drawInterruptedBeforeStartReply(baseReply) };
  }
  const deliveredReply =
    outcome.status === "interrupted"
      ? drawInterruptedByHumanReply(baseReply, outcome.drawnBatches, outcome.totalBatches)
      : `${baseReply}\n\n${DIAGRAM_DELIVERED_LINE}`;
  // 審查 G1-2：這裡只記「讓路」這個事實；「照實入卷」是 commit 的結果，
  // 等 commit 成功後另記一條 draw_interrupted_committed，不在落盤前預言成功。
  if (outcome.status === "interrupted") {
    ctx.log(
      "draw_interrupted_by_human",
      `分批上畫在第 ${outcome.drawnBatches}／${outcome.totalBatches} 段讓路`,
    );
  }
  const entry = buildDiagramEntry(primaryId, stale, draft);
  const diagramsAfter = stale
    ? (state.diagrams ?? []).map((d) => (d.catalogId === primaryId ? entry : d))
    : [...(state.diagrams ?? []), entry];
  try {
    // cards 取 prelim（本輪定案版）：一般輪與 state.cards 同一參照、行為不變；
    // 「就畫」跳門檻的輪帶著剛標好的推測卡（F3b），同輪落盤不延後。
    const { written } = await ctx.deps.dossier.commitPlan({
      cards: prelim.cards,
      diagrams: diagramsAfter,
      session: { ...prelim, diagrams: diagramsAfter },
    });
    if (outcome.status === "interrupted") {
      ctx.log("draw_interrupted_committed", "中斷當下的畫布照實入卷");
    }
    return {
      reply: deliveredReply,
      writes: written,
      diagramsAfter,
    };
  } catch (e) {
    // 審查 G1-2：沒記成的提醒「包在」已組好的回覆外——中斷輪的停手句（畫到第幾段）
    // 與完成輪的交付句都保留（那張圖真的在畫布上），只是卷宗這輪沒記成。
    ctx.log("dossier_failed", mask(String(e)));
    return { ...none, reply: dossierFailureNote(deliveredReply) };
  }
}
