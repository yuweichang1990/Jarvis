// ⚠ e2e 測試道具（T-25）：刻意不從 scene-bridge 的 barrel（index.ts）匯出——
// 公開介面不含測試道具（審查 M1）。唯一的合法消費者是 app-shell 的 e2e 縫
// （AppShell.tsx 的 __jarvisTest 掛鉤區塊，僅測試模式啟用）。
//
// appendUntaggedRects：插入「沒有 AI 標記」的矩形，模擬人畫元素——e2e 第 18 條
// 要驗「重畫不疊影、人畫元素不動」，無頭瀏覽器裡沒有筆可畫。元素不帶
// customData.jarvis，兩軌套用視之為人畫、絕不動它。正常程式不得呼叫本檔任何函式。
import { requireBound } from "./binding";

export function appendUntaggedRects(labels: string[]): void {
  const { api, deps } = requireBound();
  const skeletons = labels.map((label, i) => ({
    type: "rectangle",
    x: 40 + i * 180,
    y: 420,
    width: 140,
    height: 60,
    label: { text: label },
  }));
  const converted = deps.convert(skeletons as unknown as Parameters<typeof deps.convert>[0], {
    regenerateIds: true,
  });
  api.updateScene({ elements: [...api.getSceneElements(), ...converted] });
}
