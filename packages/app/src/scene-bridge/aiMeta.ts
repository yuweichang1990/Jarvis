// AI 元素標記（T-17）：語意鍵與 frame 標記都寫在元素的 customData.jarvis 之下。
// 語意鍵格式是「catalogId 加節點名」（例如 bridge/拍發票自動記帳）；同一張圖的
// AI 元素一律掛同一個 frameTag（以語意鍵的 catalogId 前綴識別「這張圖」）。
//
// 所有權判準（id 正典性規則，審查 H1 拍板）：一個元素被視為「AI 畫的」必須同時
// 滿足兩件事——帶 customData.jarvis 標記，**且** el.id 等於由其 semanticKey 決定性
// 導出的正典 id（deterministicId）。理由：人用 Excalidraw 複製 AI 元素時，id 必然
// 重生、customData 卻被深拷貝——只看標記會把複製品誤認成 AI 元素，在 replace 軌
// 被整批清掉、在 update 軌被 upsert 改字，等於動了人的東西。新判準下複製品自動
// 歸為人畫：兩軌都不刪、不 upsert、不當追蹤對象（殘留的舊標記不剝除——不動人的
// 元素）。本層上畫的元素 id 一律由 deterministicId 生成，所以正典性天然成立。
import { SceneApplyError } from "./errors";
import type { ExcalidrawElementLike } from "./types";

export const AI_META_KEY = "jarvis";

export interface AiMeta {
  semanticKey: string;
  frameTag: string;
}

/** 語意鍵 → 正典元素 id（本層所有上畫路徑共用的唯一 id 導出規則）。 */
export function deterministicId(semanticKey: string): string {
  return `sb__${semanticKey}`;
}

/** 取出元素的 customData.jarvis 標記（原始標記，不含正典性判斷）。 */
export function aiMetaOf(el: ExcalidrawElementLike): AiMeta | undefined {
  const meta = el.customData?.[AI_META_KEY];
  if (!meta || typeof meta !== "object") return undefined;
  const { semanticKey, frameTag } = meta as Record<string, unknown>;
  if (typeof semanticKey !== "string" || typeof frameTag !== "string") return undefined;
  return { semanticKey, frameTag };
}

/**
 * 所有權判準本體：標記在且 id 是正典 id 才算 AI 元素（見檔頭 H1 說明）。
 * 兩軌套用與讀回身分一律用這個，不得只看標記。
 */
export function canonicalAiMetaOf(el: ExcalidrawElementLike): AiMeta | undefined {
  const meta = aiMetaOf(el);
  if (meta === undefined) return undefined;
  return el.id === deterministicId(meta.semanticKey) ? meta : undefined;
}

export function isAiElement(el: ExcalidrawElementLike): boolean {
  return canonicalAiMetaOf(el) !== undefined;
}

export function semanticKeyOf(el: ExcalidrawElementLike): string | undefined {
  return canonicalAiMetaOf(el)?.semanticKey;
}

/** 語意鍵的 catalogId 前綴；缺斜線即為壞鍵，fail-closed。 */
export function frameTagOfKey(semanticKey: string): string {
  const idx = semanticKey.indexOf("/");
  if (idx <= 0) {
    throw new SceneApplyError(
      `語意鍵缺 catalogId 前綴（格式應為「catalogId/節點名」）：${semanticKey}`,
    );
  }
  return semanticKey.slice(0, idx);
}

/** 回傳補上 AI 標記的新 customData（不就地修改原物件）。 */
export function withAiMeta(
  customData: Record<string, unknown> | undefined,
  semanticKey: string,
): Record<string, unknown> {
  return { ...(customData ?? {}), [AI_META_KEY]: { semanticKey, frameTag: frameTagOfKey(semanticKey) } };
}
