// 步驟二後半：紀律檢查與「退回重寫」通道——blocking 違規把原句退回模型重寫至多一次，
// 仍違規就整輪退 StageGuide 保底問句（§7 第 2 列）。從 index.ts 純搬移，行為不變。

import { fallbackQuestion, type StageGuideDoc } from "../stageGuideCore";
import { throwIfAborted } from "./abort";
import { checkDiscipline } from "./discipline";
import { mask, type EngineContext } from "./engineContext";
import { buildSystemBlocks } from "./promptRecipe";
import { collectStream } from "./turnSteps";
import type { ChatMessage } from "./types";

const REWRITE_INSTRUCTION =
  "你上一句違反了對話紀律。請把同樣的意思重寫成一句合規的話：至多一個問句、" +
  "不宣告任何模式或階段切換、不列超過三個圖名、不要求使用者按名稱選圖。只輸出重寫後的話。";

/** 圖名對照表（中文名與英文 id 都對到 catalog id），供紀律檢查的圖名去重計數。 */
function nameMap(ctx: EngineContext): Record<string, string> {
  const map: Record<string, string> = {};
  for (const entry of ctx.deps.assets.catalog) {
    map[entry.id] = entry.id;
    map[entry.name] = entry.id;
  }
  return map;
}

/**
 * 步驟二後半：紀律檢查——blocking 違規退回重寫至多一次，仍違規整輪退保底問句。
 * 選填 signal（D1 真取消）：重寫呼叫帶著它直達 SDK；收流後中止就丟 TurnAbortedError 收手。
 */
export async function applyDiscipline(
  ctx: EngineContext,
  reply: string,
  guide: StageGuideDoc,
  system: ReturnType<typeof buildSystemBlocks>,
  messages: ChatMessage[],
  signal?: AbortSignal,
): Promise<string> {
  const violations = checkDiscipline(reply, nameMap(ctx));
  if (violations.length === 0) return reply;
  if (!violations.some((v) => v.blocking)) {
    ctx.log("discipline_notice", violations.map((v) => `${v.rule}：${v.detail}`).join("；"));
    return reply;
  }
  const rewriteMessages: ChatMessage[] = [
    ...messages,
    { role: "assistant", content: reply },
    { role: "user", content: REWRITE_INSTRUCTION },
  ];
  const rewritten = await collectStream(
    ctx.deps.api.streamMessage({
      tier: ctx.cfg.dialogueTier,
      system,
      messages: rewriteMessages,
      tools: [],
      maxTokens: ctx.cfg.dialogueMaxTokens,
      ...(signal !== undefined ? { signal } : {}),
    }),
    undefined,
    signal,
  );
  // 中止先於一切判定（D1）：喊停就收手，不退保底、不重寫。
  throwIfAborted(signal);
  // H3：重寫「呼叫失敗」與「內容仍違規」分開記錄——行為相同（退保底問句），訊號不同。
  if (rewritten.error) {
    ctx.log("rewrite_call_failed", `重寫呼叫本身失敗：${mask(rewritten.error)}，整輪退保底問句`);
    return fallbackQuestion(guide);
  }
  const second = rewritten.text.trim();
  if (second === "" || checkDiscipline(second, nameMap(ctx)).some((v) => v.blocking)) {
    ctx.log("discipline_fallback", "重寫仍違規，整輪退 StageGuide 保底問句（§7 第 2 列）");
    return fallbackQuestion(guide);
  }
  return second;
}
