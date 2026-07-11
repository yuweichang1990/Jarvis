// 上滑取消的判定純函式（T-27）：按住途中往上滑超過門檻即取消——字不送、也不留
// （通用即時通訊慣例，05-flows §3.f）。抽成純函式讓判定表可以逐格單元測試。

export { SWIPE_CANCEL_THRESHOLD_PX } from "./types";
import { SWIPE_CANCEL_THRESHOLD_PX } from "./types";

/**
 * 是否構成上滑取消。座標系是螢幕像素（y 向下遞增），所以「上滑」是 currentY 變小；
 * 位移要「超過」門檻才算（恰在門檻上不算——避免手抖誤觸）。
 */
export function isSwipeCancel(
  startY: number,
  currentY: number,
  thresholdPx: number = SWIPE_CANCEL_THRESHOLD_PX,
): boolean {
  return startY - currentY > thresholdPx;
}
