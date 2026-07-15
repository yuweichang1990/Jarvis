// 決定性假轉換器（測試共用）：真轉換器（convertToExcalidrawElements）每次呼叫會生成
// 隨機 seed/versionNonce，兩次呼叫的輸出天生不深等；凡是要「同輸入必同輸出」的性質
// 測試（planBatches 鐵律、revealScript 幀序列）都改用這支。它忠實模擬真轉換器的契約
// 形狀：容器＋綁定文字子元素、箭頭帶 start/endBinding、frame 成員補 frameId。
// 真轉換器的形狀另由 contract.excalidraw.test.ts 鎖住。
import type { ConvertFn, ExcalidrawElementLike } from "../../src/scene-bridge/types";

export function labelChild(containerId: string, text: string): ExcalidrawElementLike {
  return {
    id: `${containerId}__label`,
    type: "text",
    text,
    originalText: text,
    x: 0,
    y: 0,
    width: 40,
    height: 20,
    containerId,
  };
}

export const fakeConvert: ConvertFn = (skeletons) => {
  const out: ExcalidrawElementLike[] = [];
  const frameOf = new Map<string, string>();
  for (const sk of skeletons) {
    const id = String(sk.id);
    const labelText = (sk.label as { text?: string } | undefined)?.text;
    const customData = sk.customData as Record<string, unknown> | undefined;
    const geo = {
      x: Number(sk.x ?? 0),
      y: Number(sk.y ?? 0),
      width: Number(sk.width ?? 100),
      height: Number(sk.height ?? 60),
    };
    if (sk.type === "arrow") {
      const start = (sk.start as { id?: string } | undefined)?.id;
      const end = (sk.end as { id?: string } | undefined)?.id;
      out.push({
        id,
        type: "arrow",
        ...geo,
        startBinding: start !== undefined ? { elementId: start } : null,
        endBinding: end !== undefined ? { elementId: end } : null,
        boundElements: labelText !== undefined ? [{ id: `${id}__label`, type: "text" }] : null,
        customData,
      });
      if (labelText !== undefined) out.push(labelChild(id, labelText));
    } else if (sk.type === "frame") {
      for (const child of (sk.children as string[] | undefined) ?? []) frameOf.set(child, id);
      out.push({ id, type: "frame", name: (sk.name as string | undefined) ?? null, ...geo, customData });
    } else if (sk.type === "text") {
      const text = String(sk.text ?? "");
      out.push({ id, type: "text", text, originalText: text, ...geo, customData });
    } else {
      out.push({
        id,
        type: String(sk.type),
        ...geo,
        boundElements: labelText !== undefined ? [{ id: `${id}__label`, type: "text" }] : null,
        customData,
      });
      if (labelText !== undefined) out.push(labelChild(id, labelText));
    }
  }
  return out.map((el) => (frameOf.has(el.id) ? { ...el, frameId: frameOf.get(el.id) } : el));
};
