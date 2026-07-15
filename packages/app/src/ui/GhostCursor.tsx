// 幽靈游標（F2b，研究構想 10-1）：AI 上畫時畫布浮出的半透明假游標，替 AI 代言
// 「我現在把注意力放在畫布哪裡」。每批元素登場前游標先移到該批位置；連線（線段
// 手勢）時先跳到起點、下一拍滑到終點（視覺滑行交給 CSS transition，拍子由注入
// 時鐘驅動，測試不真等毫秒）。
//
// 架構分工：本元件只拿「換算好的畫面座標」渲染 overlay div——場景座標 → 畫面座標
// 的換算（toScreen）住在 scene-bridge（Excalidraw API 圈禁）。toScreen 回 null
//（畫布未綁定、視窗狀態不可用）就整顆不渲染：裝飾層的 fail-closed 是「不顯示」。
// 讓位與 reduced-motion 的開關在 CanvasHost：人一動筆 drawState 熄了就不再渲染本元件。
import { useEffect, useState } from "react";
import type { CursorGesture, ScenePoint, ViewportPoint } from "../scene-bridge/types";
import { realClock, type SchedulerClock } from "./batchScheduler";
import type { DrawBatch } from "./canvasHostTypes";
import { TOKENS } from "./theme";

/** 線段手勢「跳到起點 → 滑向終點」兩拍之間的間隔毫秒。 */
const GLIDE_DELAY_MS = 30;

/**
 * 下一拍的游標目標（純函式）：下一批（nextIndex）帶手勢就用它（游標先到位、元素
 * 再登場）；沒帶（淡出／落定幀）就沿用最近一個已亮相批次的手勢（游標停在原地）；
 * 開場還沒有任何手勢（前導淡出幀）就往前找第一個手勢當落點；整份都沒有回 null。
 */
export function activeCursorGesture(
  batches: readonly DrawBatch[],
  nextIndex: number,
): CursorGesture | null {
  for (let i = Math.min(nextIndex, batches.length - 1); i >= 0; i -= 1) {
    const cursor = batches[i]?.cursor;
    if (cursor !== undefined) return cursor;
  }
  for (let i = nextIndex + 1; i < batches.length; i += 1) {
    const cursor = batches[i]?.cursor;
    if (cursor !== undefined) return cursor;
  }
  return null;
}

export interface GhostCursorProps {
  /** 目前的游標手勢（場景座標）。 */
  gesture: CursorGesture;
  /** 場景座標 → 畫面座標；回 null＝換算不到，整顆游標不渲染。 */
  toScreen: (point: ScenePoint) => ViewportPoint | null;
  /** 滑行拍的時鐘（預設真 setTimeout；測試注入假時鐘）。 */
  clock?: SchedulerClock;
  /** 滑行 transition 的毫秒數（跟上畫節奏同帶，游標約在下一批登場時抵達）。 */
  travelMs: number;
}

interface CursorPose {
  point: ViewportPoint;
  /** true＝帶 transition 滑過去；false＝直接跳（線段的起點定位）。 */
  glide: boolean;
}

export function GhostCursor({ gesture, toScreen, clock = realClock, travelMs }: GhostCursorProps): JSX.Element | null {
  const [pose, setPose] = useState<CursorPose | null>(null);

  useEffect(() => {
    if (gesture.kind === "segment") {
      const from = toScreen(gesture.from);
      const to = toScreen(gesture.to);
      if (from === null || to === null) {
        setPose(null);
        return;
      }
      setPose({ point: from, glide: false }); // 先跳到起點
      const timerId = clock.setTimer(() => setPose({ point: to, glide: true }), GLIDE_DELAY_MS);
      return () => clock.clearTimer(timerId);
    }
    const point = toScreen(gesture.to);
    setPose(point === null ? null : { point, glide: true });
  }, [gesture, toScreen, clock]);

  if (pose === null) return null;
  return (
    <div
      data-testid="ghost-cursor"
      aria-hidden="true"
      style={{
        ...cursorStyle,
        left: pose.point.x,
        top: pose.point.y,
        transition: pose.glide ? `left ${travelMs}ms ease, top ${travelMs}ms ease` : "none",
      }}
    />
  );
}

// 小小的半透明「筆尖」：淚滴形指標，不帶任何文字（話術照舊由藥丸負責）。
const cursorStyle: React.CSSProperties = {
  position: "absolute",
  width: 14,
  height: 14,
  marginLeft: -2,
  marginTop: -2,
  borderRadius: "50% 50% 50% 0",
  transform: "rotate(-45deg)",
  background: TOKENS.overlaySurface,
  opacity: 0.55,
  pointerEvents: "none",
  zIndex: 9, // 低於藥丸（10）：游標是氛圍，狀態與「停」鈕永遠在上面
};
