// 測試共用的 Excalidraw 元素 fixture 產生器。形狀比照 contract.excalidraw.test.ts
// 對真轉換器（convertToExcalidrawElements）實測到的輸出：容器帶 boundElements 指向
// 文字子元素、文字子元素以 containerId 回指容器、箭頭以 startBinding／endBinding 記兩端。
import type { ExcalidrawElementLike } from "../../src/scene-bridge/types";

type Overrides = Partial<ExcalidrawElementLike> & Record<string, unknown>;

export function rect(id: string, over: Overrides = {}): ExcalidrawElementLike {
  return {
    id,
    type: "rectangle",
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    ...over,
  } as ExcalidrawElementLike;
}

export function textEl(id: string, text: string, over: Overrides = {}): ExcalidrawElementLike {
  return {
    id,
    type: "text",
    text,
    originalText: text,
    x: 0,
    y: 0,
    width: 50,
    height: 20,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    containerId: null,
    ...over,
  } as ExcalidrawElementLike;
}

/** 綁在容器上的文字子元素（真轉換器對 label 的產物）。 */
export function boundText(id: string, containerId: string, text: string): ExcalidrawElementLike {
  return textEl(id, text, { containerId });
}

export function arrow(
  id: string,
  fromId: string | null,
  toId: string | null,
  over: Overrides = {},
): ExcalidrawElementLike {
  return {
    id,
    type: "arrow",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    startBinding: fromId ? { elementId: fromId } : null,
    endBinding: toId ? { elementId: toId } : null,
    boundElements: null,
    ...over,
  } as ExcalidrawElementLike;
}

export function frameEl(id: string, name: string, over: Overrides = {}): ExcalidrawElementLike {
  return {
    id,
    type: "frame",
    name,
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    ...over,
  } as ExcalidrawElementLike;
}

/** AI 元素標記（customData.jarvis），frameTag 取語意鍵的 catalogId 前綴。 */
export function aiMeta(semanticKey: string): Record<string, unknown> {
  return { jarvis: { semanticKey, frameTag: semanticKey.split("/")[0] } };
}

export function aiRect(id: string, semanticKey: string, over: Overrides = {}): ExcalidrawElementLike {
  return rect(id, { customData: aiMeta(semanticKey), ...over });
}

/** 語意鍵的正典 id（所有權判準的另一半：標記＋id 都對才算 AI 元素，見 aiMeta.ts）。 */
export function canonicalId(semanticKey: string): string {
  return `sb__${semanticKey}`;
}

/** 由本層畫上去的 AI 元素（id 為正典 id）——兩軌套用測試的標準 fixture。 */
export function canonicalAiRect(semanticKey: string, over: Overrides = {}): ExcalidrawElementLike {
  return aiRect(canonicalId(semanticKey), semanticKey, over);
}

/** 深凍結：測試用來證明純函式不就地修改輸入。 */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}
