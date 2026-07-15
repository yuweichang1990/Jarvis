// F2b 幽靈游標的座標換算（場景座標 → 畫面座標）。換算必須留在 scene-bridge
//（Excalidraw API 圈禁）；CanvasHost 只拿換算好的畫面座標渲染 overlay div。
// 公式與 Excalidraw 的視窗換算一致：畫面座標 =（場景座標 + scroll）× zoom。
// fail-closed：視窗狀態缺欄、非有限數或 zoom 非正數 → 回 null（游標不顯示），
// 絕不渲染亂數座標。
import { describe, it, expect } from "vitest";
import { sceneToViewportPoint } from "../../src/scene-bridge/viewport";

describe("sceneToViewportPoint", () => {
  it("標準換算：(場景 + scroll) × zoom", () => {
    const appState = { scrollX: 10, scrollY: -5, zoom: { value: 2 } };
    expect(sceneToViewportPoint(appState, { x: 3, y: 4 })).toEqual({ x: 26, y: -2 });
  });

  it("zoom 也接受純數字形（對上游形狀變動保守相容）", () => {
    expect(sceneToViewportPoint({ scrollX: 0, scrollY: 0, zoom: 1.5 }, { x: 10, y: 20 })).toEqual({
      x: 15,
      y: 30,
    });
  });

  it("缺欄、非數字、NaN、zoom ≤ 0：一律回 null（fail-closed，不給亂數座標）", () => {
    expect(sceneToViewportPoint({}, { x: 1, y: 1 })).toBeNull();
    expect(sceneToViewportPoint({ scrollX: 0, scrollY: 0 }, { x: 1, y: 1 })).toBeNull();
    expect(sceneToViewportPoint({ scrollX: "0", scrollY: 0, zoom: { value: 1 } }, { x: 1, y: 1 })).toBeNull();
    expect(sceneToViewportPoint({ scrollX: NaN, scrollY: 0, zoom: { value: 1 } }, { x: 1, y: 1 })).toBeNull();
    expect(sceneToViewportPoint({ scrollX: 0, scrollY: 0, zoom: { value: 0 } }, { x: 1, y: 1 })).toBeNull();
    expect(sceneToViewportPoint({ scrollX: 0, scrollY: 0, zoom: { value: -1 } }, { x: 1, y: 1 })).toBeNull();
  });

  it("點本身非有限數也回 null", () => {
    const appState = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };
    expect(sceneToViewportPoint(appState, { x: Number.POSITIVE_INFINITY, y: 0 })).toBeNull();
  });
});
