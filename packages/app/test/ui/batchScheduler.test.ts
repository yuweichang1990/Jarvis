// T-22 批次節奏器（batchScheduler）測試：AI 上畫「一批一個語意單位、每批間隔約
// 150–250 毫秒」的節奏，寫成可注入時鐘的純邏輯，測試不真等毫秒（用 createFakeClock
// 手動推進）。驗收要點：逐批依序觸發、間隔落在 150–250 帶、中斷即凍結進度並回報。
import { describe, it, expect, vi } from "vitest";
import { createFakeClock } from "./fakeClock";
import {
  BATCH_INTERVAL_MAX_MS,
  BATCH_INTERVAL_MIN_MS,
  DEFAULT_BATCH_INTERVAL_MS,
  createBatchScheduler,
} from "../../src/ui/batchScheduler";

describe("createBatchScheduler", () => {
  it("start 立刻畫第一批，之後每一拍畫下一批，依序畫完全部", () => {
    const drawn: number[] = [];
    const onComplete = vi.fn();
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 3,
      onBatch: (i) => drawn.push(i),
      onComplete,
      clock: fake.clock,
    });

    scheduler.start();
    expect(drawn).toEqual([0]); // 第一批立即上畫（instant feedback）
    expect(scheduler.progress()).toEqual({ drawnBatches: 1, totalBatches: 3, done: false });

    fake.tick();
    expect(drawn).toEqual([0, 1]);

    fake.tick();
    expect(drawn).toEqual([0, 1, 2]);
    expect(scheduler.progress()).toEqual({ drawnBatches: 3, totalBatches: 3, done: true });
    expect(scheduler.isRunning()).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(fake.pending()).toBe(0); // 畫完不留計時器
  });

  it("每批排程間隔預設落在 150–250 毫秒帶（預設 200）", () => {
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 4,
      onBatch: () => {},
      clock: fake.clock,
    });
    scheduler.start();
    fake.tick();
    fake.tick();
    expect(fake.calls.length).toBeGreaterThan(0);
    for (const ms of fake.calls) {
      expect(ms).toBeGreaterThanOrEqual(BATCH_INTERVAL_MIN_MS);
      expect(ms).toBeLessThanOrEqual(BATCH_INTERVAL_MAX_MS);
    }
    expect(fake.calls[0]).toBe(DEFAULT_BATCH_INTERVAL_MS);
  });

  it("自訂間隔被夾回 150–250 帶（太小夾到 150、太大夾到 250）", () => {
    const tooSmall = createFakeClock();
    createBatchScheduler({ totalBatches: 2, onBatch: () => {}, intervalMs: 10, clock: tooSmall.clock }).start();
    expect(tooSmall.calls[0]).toBe(BATCH_INTERVAL_MIN_MS);

    const tooLarge = createFakeClock();
    createBatchScheduler({ totalBatches: 2, onBatch: () => {}, intervalMs: 9999, clock: tooLarge.clock }).start();
    expect(tooLarge.calls[0]).toBe(BATCH_INTERVAL_MAX_MS);
  });

  it("stop 中斷：凍結進度、取消待觸發計時器、不再往下畫，回傳當下進度", () => {
    const drawn: number[] = [];
    const onComplete = vi.fn();
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 5,
      onBatch: (i) => drawn.push(i),
      onComplete,
      clock: fake.clock,
    });

    scheduler.start(); // drawn=[0]
    fake.tick(); // drawn=[0,1]
    const progress = scheduler.stop();

    expect(progress).toEqual({ drawnBatches: 2, totalBatches: 5, done: false });
    expect(scheduler.isRunning()).toBe(false);
    expect(fake.pending()).toBe(0);

    fake.tick(); // 已無待觸發計時器
    expect(drawn).toEqual([0, 1]); // 中斷後不再畫
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("零批：start 即視為畫完，onComplete 觸發，進度 0/0 done", () => {
    const onComplete = vi.fn();
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 0,
      onBatch: () => {
        throw new Error("零批不該畫任何一批");
      },
      onComplete,
      clock: fake.clock,
    });
    scheduler.start();
    expect(scheduler.progress()).toEqual({ drawnBatches: 0, totalBatches: 0, done: true });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(fake.pending()).toBe(0);
  });

  it("start 前查進度為 0/total 未完成；重複 start 或畫完後再 start 皆無副作用", () => {
    const drawn: number[] = [];
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 2,
      onBatch: (i) => drawn.push(i),
      clock: fake.clock,
    });

    expect(scheduler.progress()).toEqual({ drawnBatches: 0, totalBatches: 2, done: false });
    expect(scheduler.isRunning()).toBe(false);

    scheduler.start();
    scheduler.start(); // 重複啟動：不重畫第一批
    expect(drawn).toEqual([0]);

    fake.tick(); // 畫完
    scheduler.start(); // 畫完後再啟動：無副作用
    expect(drawn).toEqual([0, 1]);
  });

  it("M4：某批 onBatch 拋錯 → 停在該批、running 轉 false、onError 收到原錯誤與進度、不再排下一拍", () => {
    const boom = new Error("paint boom");
    const drawn: number[] = [];
    const onError = vi.fn();
    const onComplete = vi.fn();
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 4,
      onBatch: (i) => {
        if (i === 1) throw boom;
        drawn.push(i);
      },
      onError,
      onComplete,
      clock: fake.clock,
    });

    scheduler.start(); // 批 0 成功
    fake.tick(); // 批 1 拋錯
    expect(drawn).toEqual([0]);
    expect(scheduler.isRunning()).toBe(false);
    expect(scheduler.progress()).toEqual({ drawnBatches: 1, totalBatches: 4, done: false });
    expect(onError).toHaveBeenCalledWith(boom);
    expect(onComplete).not.toHaveBeenCalled();
    expect(fake.pending()).toBe(0);

    fake.tick(); // 已無待觸發計時器，不再往下畫
    expect(drawn).toEqual([0]);
  });

  it("M5：reducedMotion 時一次到位——同步畫完全部、完全不排計時器", () => {
    const drawn: number[] = [];
    const onComplete = vi.fn();
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({
      totalBatches: 3,
      onBatch: (i) => drawn.push(i),
      onComplete,
      reducedMotion: true,
      clock: fake.clock,
    });

    scheduler.start();
    expect(drawn).toEqual([0, 1, 2]); // 一次收到全部
    expect(fake.calls.length).toBe(0); // 完全沒排計時器
    expect(fake.pending()).toBe(0);
    expect(scheduler.progress()).toEqual({ drawnBatches: 3, totalBatches: 3, done: true });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("L3：stop 連呼兩次冪等——第二次回同進度、不再清計時器、不拋錯", () => {
    const fake = createFakeClock();
    const scheduler = createBatchScheduler({ totalBatches: 5, onBatch: () => {}, clock: fake.clock });
    scheduler.start();
    fake.tick();
    const first = scheduler.stop();
    const second = scheduler.stop();
    expect(second).toEqual(first);
    expect(scheduler.isRunning()).toBe(false);
    expect(fake.pending()).toBe(0);
  });
});
