// Mermaid 轉入的補鍵層（T-17）：mermaid-to-excalidraw 轉出的骨架在「轉入當下」
// 由本層替每個元素補上語意鍵與 frame 標記（ADR-12「當下即綁定」——事後不再解讀），
// 並把元素 id 重寫成語意鍵導出的正典 id（deterministicId）——所有權判準是
// 「標記＋正典 id」兩者都成立（id 正典性規則，見 aiMeta.ts 檔頭 H1 說明），
// Mermaid 路徑與 skeleton 路徑共用同一條 id 導出邏輯，才不會有兩套正典。
// Mermaid 僅用於一張圖的第一版草稿，之後的更新一律走帶語意鍵的 skeleton 路徑。
import { deterministicId, withAiMeta } from "./aiMeta";

/** mermaid-to-excalidraw 轉出的骨架元素（形狀由合約測試與 e2e 鎖住，這裡放寬讀取）。 */
export type ImportedSkeleton = Record<string, unknown>;

function labelTextOf(el: ImportedSkeleton): string | undefined {
  const label = el.label as { text?: unknown } | undefined;
  if (label && typeof label.text === "string" && label.text.length > 0) return label.text;
  if (typeof el.text === "string" && el.text.length > 0) return el.text;
  return undefined;
}

function endpointId(ref: unknown): string {
  return ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string"
    ? ((ref as { id: string }).id)
    : "?";
}

/** 端點指涉（start/end 的 {id}）換成新 id；非 id 形式的指涉原樣保留。 */
function remapRef(ref: unknown, idMap: Map<string, string>): unknown {
  if (ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string") {
    const oldId = (ref as { id: string }).id;
    const newId = idMap.get(oldId);
    if (newId !== undefined) return { ...(ref as object), id: newId };
  }
  return ref;
}

/**
 * 替每個骨架元素補上 customData.jarvis（semanticKey 加 frameTag）並重寫 id 為正典 id。
 * 鍵的推導決定性：帶文字者用「catalogId/文字」，箭頭用「catalogId/edge:起點id->終點id」
 * （用轉換器原始 id，穩定可讀），其餘用「catalogId/型別:流水號」；撞鍵加 #N 去重
 * （鍵是跨輪 upsert 的比對鍵，必須唯一）。id 重寫後，箭頭 start/end、frame children
 * 與 frameId 的指涉同步改指新 id。純函式：回傳新陣列與新元素物件，不動輸入。
 *
 * 語意鍵同時放頂層 semanticKey：importMermaid 改為只解析不畫之後，補鍵後的骨架要能
 * 直接通過 skeleton 批次驗證（validateSkeletonBatch），走 applySkeleton 單一畫圖路徑；
 * 上畫前 planBatches 會剝掉這個驗證用欄位，不殘留到場景元素上。
 */
export function tagImportedSkeletons(
  skeletons: readonly ImportedSkeleton[],
  catalogId: string,
): ImportedSkeleton[] {
  const used = new Map<string, number>();
  const assigned = new Set<string>();
  // 撞鍵去重要對「已發出的鍵」查重，不能只數 base 出現次數——否則真實標籤剛好叫
  // 「A#2」時會與加序號製造出的「A#2」相撞（語意鍵是跨輪 upsert 比對鍵，必須唯一）。
  const uniquify = (base: string): string => {
    let count = (used.get(base) ?? 0) + 1;
    let candidate = count === 1 ? base : `${base}#${count}`;
    while (assigned.has(candidate)) {
      count += 1;
      candidate = `${base}#${count}`;
    }
    used.set(base, count);
    assigned.add(candidate);
    return candidate;
  };

  // 第一遍：決定每個元素的語意鍵與新 id（舊 id → 新 id 映射表）。
  const keys: string[] = [];
  const idMap = new Map<string, string>();
  skeletons.forEach((el, index) => {
    const text = labelTextOf(el);
    let base: string;
    if (text !== undefined) {
      base = `${catalogId}/${text}`;
    } else if (el.type === "arrow") {
      base = `${catalogId}/edge:${endpointId(el.start)}->${endpointId(el.end)}`;
    } else {
      base = `${catalogId}/${String(el.type)}:${index}`;
    }
    const semanticKey = uniquify(base);
    keys.push(semanticKey);
    if (typeof el.id === "string") idMap.set(el.id, deterministicId(semanticKey));
  });

  // 第二遍：重寫 id 與所有指涉，補上 AI 標記。
  return skeletons.map((el, index) => {
    const semanticKey = keys[index];
    const next: ImportedSkeleton = {
      ...el,
      id: deterministicId(semanticKey),
      semanticKey,
      customData: withAiMeta(el.customData as Record<string, unknown> | undefined, semanticKey),
    };
    if (el.start !== undefined) next.start = remapRef(el.start, idMap);
    if (el.end !== undefined) next.end = remapRef(el.end, idMap);
    if (typeof el.frameId === "string" && idMap.has(el.frameId)) {
      next.frameId = idMap.get(el.frameId);
    }
    if (Array.isArray(el.children)) {
      next.children = el.children.map((c) => (typeof c === "string" ? (idMap.get(c) ?? c) : c));
    }
    return next;
  });
}
