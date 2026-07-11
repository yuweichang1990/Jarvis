// 假時鐘：讓批次節奏器（batchScheduler）不必真的等毫秒就能逐拍推進。
// 只維護「目前掛著的計時器」，tick() 把它們各觸發一次；calls 記下每次排程用的毫秒數，
// 供「間隔落在 150–250 毫秒帶」的不變式測試檢查。節奏器同一時間只掛一個計時器，
// 所以 tick() 一次剛好推進一拍。
import type { SchedulerClock } from "../../src/ui/batchScheduler";

export interface FakeClock {
  clock: SchedulerClock;
  /** 每次 setTimer 傳入的毫秒數（依序）。 */
  calls: number[];
  /** 觸發目前所有掛著的計時器各一次（節奏器一次只掛一個）。 */
  tick: () => void;
  /** 目前掛著幾個計時器。 */
  pending: () => number;
}

export function createFakeClock(): FakeClock {
  const timers = new Map<number, () => void>();
  const calls: number[] = [];
  let nextId = 0;

  const clock: SchedulerClock = {
    setTimer(callback, ms) {
      nextId += 1;
      timers.set(nextId, callback);
      calls.push(ms);
      return nextId;
    },
    clearTimer(id) {
      timers.delete(id);
    },
  };

  return {
    clock,
    calls,
    tick() {
      const pending = [...timers.values()];
      timers.clear();
      for (const callback of pending) callback();
    },
    pending: () => timers.size,
  };
}
