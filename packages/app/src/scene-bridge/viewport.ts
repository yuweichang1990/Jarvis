// 場景座標 → 畫面座標的換算（F2b 幽靈游標用）。
//
// 白話：畫布會捲動、會縮放，圖上一個框的「世界座標」跟它此刻落在螢幕上的像素位置
// 不是同一回事。幽靈游標是浮在畫布上的 overlay div，要用像素位置擺——這支純函式
// 負責那一步換算。公式與 Excalidraw 的視窗換算一致：畫面 =（場景 + scroll）× zoom。
// 換算住在 scene-bridge（Excalidraw API 圈禁）：appState 的形狀是 Excalidraw 的內務，
// CanvasHost 只拿換算好的畫面座標渲染。
//
// fail-closed：appState 缺欄、非有限數、zoom 非正數，或點本身非有限數 → 回 null。
// 游標是純裝飾層，「換算不到」的正確表現是不顯示，絕不渲染亂數座標。
import type { ScenePoint, ViewportPoint } from "./types";

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 讀 zoom：Excalidraw 是 { value: number }，保守也接受純數字形。 */
function zoomOf(appState: Record<string, unknown>): number | null {
  const raw = appState.zoom;
  const value =
    typeof raw === "object" && raw !== null ? (raw as { value?: unknown }).value : raw;
  const zoom = finiteNumber(value);
  return zoom !== null && zoom > 0 ? zoom : null;
}

/** 場景點換算成畫面點；視窗狀態不可用回 null（游標不顯示）。純函式。 */
export function sceneToViewportPoint(
  appState: Record<string, unknown>,
  point: ScenePoint,
): ViewportPoint | null {
  const scrollX = finiteNumber(appState.scrollX);
  const scrollY = finiteNumber(appState.scrollY);
  const zoom = zoomOf(appState);
  const x = finiteNumber(point.x);
  const y = finiteNumber(point.y);
  if (scrollX === null || scrollY === null || zoom === null || x === null || y === null) return null;
  return { x: (x + scrollX) * zoom, y: (y + scrollY) * zoom };
}
