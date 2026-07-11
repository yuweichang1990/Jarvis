// AI 分批上畫的狀態掛鉤（T-22）。
//
// 把「跑節奏器、記進度、被中斷就凍結並回報」這段邏輯從 CanvasHost 抽出來，讓元件本體專心
// 管掛載與 pen-only。對外只給兩樣：目前上畫狀態（畫藥丸用）與一個中斷函式（人動筆或按停時呼叫）。
import { useCallback, useEffect, useRef, useState } from "react";
import { createBatchScheduler, type BatchScheduler, type SchedulerClock } from "./batchScheduler";
import type { DrawInterrupt, DrawingJob, InterruptReason } from "./canvasHostTypes";

export interface DrawState {
  active: boolean;
  drawnBatches: number;
  totalBatches: number;
}

const IDLE: DrawState = { active: false, drawnBatches: 0, totalBatches: 0 };

export interface BatchDrawing {
  drawState: DrawState;
  /** 中斷目前上畫：停剩餘批次、凍結進度、發出帶進度的中斷訊號。閒置時無副作用。 */
  interrupt: (reason: InterruptReason) => void;
}

export function useBatchDrawing(
  drawing: DrawingJob | null | undefined,
  clock: SchedulerClock | undefined,
  onInterrupt: ((interrupt: DrawInterrupt) => void) | undefined,
  reducedMotion: boolean,
): BatchDrawing {
  const [drawState, setDrawState] = useState<DrawState>(IDLE);
  const schedulerRef = useRef<BatchScheduler | null>(null);
  // 用 ref 讀最新的 clock、回呼與減少動態旗標，讓上畫 effect 只依賴 drawing、不因父層重繪而重啟。
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const onInterruptRef = useRef(onInterrupt);
  onInterruptRef.current = onInterrupt;

  const interrupt = useCallback((reason: InterruptReason) => {
    const scheduler = schedulerRef.current;
    if (!scheduler || !scheduler.isRunning()) return;
    const progress = scheduler.stop();
    setDrawState({ active: false, drawnBatches: progress.drawnBatches, totalBatches: progress.totalBatches });
    onInterruptRef.current?.({
      reason,
      drawnBatches: progress.drawnBatches,
      totalBatches: progress.totalBatches,
    });
  }, []);

  useEffect(() => {
    if (!drawing) {
      setDrawState((prev) => (prev.active ? { ...prev, active: false } : prev));
      return;
    }
    const total = drawing.batches.length;
    const scheduler = createBatchScheduler({
      totalBatches: total,
      intervalMs: drawing.intervalMs,
      reducedMotion: reducedMotionRef.current,
      clock: clockRef.current,
      onBatch: (index) => {
        drawing.paintBatch(drawing.batches[index], index);
        setDrawState({ active: true, drawnBatches: index + 1, totalBatches: total });
      },
      onComplete: () => setDrawState((prev) => ({ ...prev, active: false })),
      // 某批上畫拋錯：走與中斷相同的收尾，但 reason 為 error 並帶原錯誤，讓上層走保底鏈。
      onError: (error) => {
        const drawnBatches = schedulerRef.current?.progress().drawnBatches ?? 0;
        setDrawState({ active: false, drawnBatches, totalBatches: total });
        onInterruptRef.current?.({ reason: "error", drawnBatches, totalBatches: total, error });
      },
    });
    schedulerRef.current = scheduler;
    setDrawState({ active: true, drawnBatches: 0, totalBatches: total });
    scheduler.start();
    return () => {
      scheduler.stop();
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
    };
  }, [drawing]);

  return { drawState, interrupt };
}
