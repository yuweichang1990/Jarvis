// 場景 JSON 規範化序列化（04-data §5）。目的：讓「只改一個框的字」的 diff 不無謂爆炸——
// 同一場景在揮發欄位（updated、versionNonce）變動、鍵順序被打亂後重存，輸出位元完全相同。
//
// 四條規則（缺一不可）：
//  1. 鍵排序：所有物件的鍵按字母序輸出；元素陣列維持場景順序（不排序）。
//  2. 固定縮排：兩空格、結尾換行。
//  3. 剝離揮發欄位：移除 updated；versionNonce 歸一為固定常數（讀檔時 Excalidraw 自行補回）。
//  4. 過濾軟刪除：剔除 isDeleted=true 的殭屍元素（Excalidraw 用軟刪除，不清會讓檔案長胖）。

/** versionNonce 歸一後的固定常數（任何固定值都能達成「diff 為零」，取 1）。 */
export const CANONICAL_VERSION_NONCE = 1;

// 遞迴規範化：物件鍵字母序、剝 updated、versionNonce 歸一；陣列保序。純轉換，不改輸入。
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalize);
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (key === "updated") {
        continue; // 剝離揮發欄位
      }
      if (key === "versionNonce") {
        out[key] = CANONICAL_VERSION_NONCE; // 歸一為固定常數
        continue;
      }
      out[key] = normalize(source[key]);
    }
    return out;
  }
  return value;
}

/**
 * 把場景物件序列化成規範化字串（落盤前呼叫）。回傳新字串，不修改輸入。
 * scene.elements 若為陣列，先剔除 isDeleted=true 的元素再規範化。
 */
export function canonicalizeScene(scene: unknown): string {
  const clone = structuredClone(scene);
  if (clone !== null && typeof clone === "object" && Array.isArray((clone as { elements?: unknown }).elements)) {
    const withElements = clone as { elements: Array<Record<string, unknown>> };
    withElements.elements = withElements.elements.filter((el) => !(el && el.isDeleted === true));
  }
  const normalized = normalize(clone);
  return JSON.stringify(normalized, null, 2) + "\n";
}
