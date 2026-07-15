// SkeletonElement（AI 畫圖指令）→ Excalidraw 官方骨架（convertToExcalidrawElements
// 的輸入）的決定性建構（T-17）。id 由語意鍵決定（sb__ 前綴），因此同一份草稿永遠
// 產出同一批 id——這讓「replace 軌清舊上新」與「upsert 軌同鍵保 id」都有穩定地基。
import { SceneApplyError } from "./errors";
import { deterministicId, frameTagOfKey, withAiMeta } from "./aiMeta";
import { colorOf, tryEntityKeyOf } from "./entitySignature";
import type { SkeletonElement } from "./types";

const NODE_WIDTH = 200;
const NODE_HEIGHT = 80;
const GRID_COLS = 4;
const GRID_X_GAP = 260;
const GRID_Y_GAP = 140;

export { deterministicId };

/**
 * 驗證一批草稿：每個元素必有 semanticKey 與 type、鍵帶 catalogId 前綴、鍵批內唯一
 * （審查 H2：鍵是 upsert 比對鍵與正典 id 來源，重複即歧義）、整批同屬一張圖（同一
 * catalogId）、frameKey 指涉的 frame 必須在批內（審查 L1，與箭頭指涉一致）。
 * 回傳 frameTag。fail-closed：不合就丟 SceneApplyError。
 */
export function validateSkeletonBatch(skeletons: readonly SkeletonElement[]): string {
  if (skeletons.length === 0) throw new SceneApplyError("空草稿：沒有任何元素可套用");
  let frameTag: string | undefined;
  const seenKeys = new Set<string>();
  for (const sk of skeletons) {
    if (typeof sk.semanticKey !== "string" || sk.semanticKey.length === 0 || typeof sk.type !== "string") {
      throw new SceneApplyError("skeleton 元素缺 semanticKey 或 type（應先過 skeleton-draft schema 驗證）");
    }
    if (seenKeys.has(sk.semanticKey)) {
      throw new SceneApplyError(`同一批草稿內語意鍵重複：${sk.semanticKey}（鍵必須唯一）`);
    }
    seenKeys.add(sk.semanticKey);
    const tag = frameTagOfKey(sk.semanticKey);
    if (frameTag === undefined) frameTag = tag;
    else if (frameTag !== tag) {
      throw new SceneApplyError(`同一批草稿混用不同圖別：${frameTag} 與 ${tag}（一張圖一批）`);
    }
  }
  const frameKeys = new Set(
    skeletons.filter((sk) => sk.type === "frame").map((sk) => sk.semanticKey),
  );
  for (const sk of skeletons) {
    if (sk.frameKey !== undefined && !frameKeys.has(sk.frameKey)) {
      throw new SceneApplyError(`frameKey 指涉的 frame 不在批內：${sk.frameKey}`);
    }
  }
  return frameTag as string;
}

/**
 * 把 SkeletonElement 批次建成 Excalidraw 骨架。
 * - 節點走決定性網格排版（skeleton 直出是近似起草，位置之後由人接手，ADR-12）。
 * - 箭頭以 start/end 的語意鍵指涉解析成 id；鍵不在批內時查 resolveKeyToId
 *   （upsert 軌用它指向場上既有元素），仍解不開就 fail-closed。
 * - frame 以 frameKey 歸屬收集 children。
 */
export function buildExcalidrawSkeletons(
  skeletons: readonly SkeletonElement[],
  opts: { originX?: number; originY?: number; resolveKeyToId?: (key: string) => string | undefined } = {},
): Record<string, unknown>[] {
  const originX = opts.originX ?? 80;
  const originY = opts.originY ?? 80;
  const idOf = new Map<string, string>();
  for (const sk of skeletons) idOf.set(sk.semanticKey, deterministicId(sk.semanticKey));
  const resolve = (key: string): string => {
    const inBatch = idOf.get(key);
    if (inBatch !== undefined) return inBatch;
    const outside = opts.resolveKeyToId?.(key);
    if (outside !== undefined) return outside;
    throw new SceneApplyError(`箭頭指涉的語意鍵不存在：${key}`);
  };

  const nodes = skeletons.filter((sk) => sk.type !== "arrow" && sk.type !== "frame");
  const built: Record<string, unknown>[] = [];
  let cell = 0;
  for (const sk of nodes) {
    const col = cell % GRID_COLS;
    const row = Math.floor(cell / GRID_COLS);
    cell += 1;
    const base = {
      id: idOf.get(sk.semanticKey),
      x: originX + col * GRID_X_GAP,
      y: originY + row * GRID_Y_GAP,
      customData: withAiMeta(undefined, sk.semanticKey),
    };
    // 誕生時上妝（F4）：只在元素誕生（本函式建新元素）時給節點上簽名色——色由 entityKey
    // 決定性算出，同一節點名在不同「skeleton 直出」的圖裡必得同色。既存元素不經此路徑，
    // 故永不回頭被改樣式（人改過的顏色天然存活）。只上元件（節點）：箭頭與 frame 不上。
    // 上妝是裝飾、best-effort：推不出 entityKey（節點名為空這類 schema 仍放行的邊界）就
    // 不上色、照樣把節點畫出來，絕不因為算不出簽名而讓整批畫圖失敗（保底＝不上色，非報錯）。
    // 範圍界線：mermaid 匯入的圖走另一條路徑（planPreConverted），不經本函式、吃 Excalidraw
    // 預設色；跨圖同色的承諾目前只在 skeleton 直出的圖之間成立（改名同步與 mermaid 路徑上妝
    // 列 F4 deferred，見決策 2026-07-15-entity-registry）。
    const entityKey = tryEntityKeyOf(sk.semanticKey);
    const strokeColor = entityKey !== undefined ? colorOf(entityKey) : undefined;
    if (sk.type === "text") {
      built.push({
        ...base,
        type: "text",
        text: sk.label ?? "",
        width: NODE_WIDTH,
        height: 24,
        ...(strokeColor !== undefined ? { strokeColor } : {}),
      });
    } else {
      built.push({
        ...base,
        type: sk.type,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        ...(strokeColor !== undefined ? { strokeColor } : {}),
        ...(sk.label !== undefined ? { label: { text: sk.label } } : {}),
      });
    }
  }

  for (const sk of skeletons) {
    if (sk.type !== "frame") continue;
    const children = skeletons
      .filter((m) => m.frameKey === sk.semanticKey && m.type !== "frame")
      .map((m) => idOf.get(m.semanticKey) as string);
    built.push({
      id: idOf.get(sk.semanticKey),
      type: "frame",
      children,
      ...(sk.label !== undefined ? { name: sk.label } : {}),
      customData: withAiMeta(undefined, sk.semanticKey),
    });
  }

  for (const sk of skeletons) {
    if (sk.type !== "arrow") continue;
    if (!sk.start?.semanticKey || !sk.end?.semanticKey) {
      throw new SceneApplyError(`箭頭 ${sk.semanticKey} 缺 start 或 end 指涉`);
    }
    built.push({
      id: idOf.get(sk.semanticKey),
      type: "arrow",
      x: originX,
      y: originY,
      width: GRID_X_GAP,
      height: 0,
      start: { id: resolve(sk.start.semanticKey) },
      end: { id: resolve(sk.end.semanticKey) },
      ...(sk.label !== undefined ? { label: { text: sk.label } } : {}),
      customData: withAiMeta(undefined, sk.semanticKey),
    });
  }

  return built;
}
