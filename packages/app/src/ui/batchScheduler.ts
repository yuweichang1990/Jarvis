// 批次上畫節奏器（T-22）。
//
// 白話：AI 產出的一張圖分成好幾個「語意單位」（一個框連它的字、一條箭頭連它的標籤），
// 這支節奏器負責「一批一批、隔一小段時間送出去畫」，讓人眼看得出圖是一筆筆長出來的，
// 而不是瞬間全部冒出來。第一批立刻上畫（給人即時回饋），之後每隔約 150–250 毫秒送下一批。
//
// 為什麼寫成這樣：把「等多久、畫到第幾批、能不能中途喊停」全部收進一個純邏輯的控制器，
// 時鐘（setTimer/clearTimer）由外面注入——測試就能塞一個假時鐘手動推進，不必真的等毫秒
// （對應任務卡「節奏器寫成可注入時鐘的純邏輯，測試不真等毫秒」）。真正「畫這一批」是什麼、
// 「一批」裝什麼內容，都由呼叫端用 onBatch(index) 自己決定，本節奏器只管拍子與進度。

/** 可注入的時鐘介面：預設接真的 setTimeout/clearTimeout，測試接假時鐘。 */
export interface SchedulerClock {
  setTimer(callback: () => void, ms: number): number;
  clearTimer(id: number): void;
}

export const BATCH_INTERVAL_MIN_MS = 150;
export const BATCH_INTERVAL_MAX_MS = 250;
export const DEFAULT_BATCH_INTERVAL_MS = 200;

/** 上畫進度：已畫批數、總批數、是否全部畫完。 */
export interface BatchProgress {
  drawnBatches: number;
  totalBatches: number;
  done: boolean;
}

export interface BatchSchedulerOptions {
  /** 這張圖要分幾批畫。 */
  totalBatches: number;
  /** 畫第 index 批（呼叫端據此把該批元素送進 SceneBridge）。 */
  onBatch: (index: number) => void;
  /** 全部批次畫完時觸發（中斷或拋錯不算畫完，不會呼叫）。 */
  onComplete?: () => void;
  /** 某批 onBatch 拋錯時觸發：停排程、running 轉 false，交原錯誤給上層走保底鏈。 */
  onError?: (error: unknown) => void;
  /** 每批間隔毫秒；超出 150–250 帶會被夾回，未給用預設 200。 */
  intervalMs?: number;
  /** 偏好減少動態時為 true：start 即同步畫完全部、完全不排計時器。 */
  reducedMotion?: boolean;
  /** 注入時鐘（預設真的 setTimeout）。 */
  clock?: SchedulerClock;
}

export interface BatchScheduler {
  /** 開始上畫：立即畫第一批，之後每一拍畫下一批。重複呼叫無副作用。 */
  start(): void;
  /** 中斷：凍結進度、取消待觸發的下一拍，回傳當下進度（done 為 false）。 */
  stop(): BatchProgress;
  /** 查目前進度。 */
  progress(): BatchProgress;
  /** 是否還在上畫（尚未畫完也未中斷）。 */
  isRunning(): boolean;
}

/** 真時鐘（預設）：接原生 setTimeout。匯出給同層其他拍子使用（幽靈游標的滑行拍）。 */
export const realClock: SchedulerClock = {
  setTimer: (callback, ms) => setTimeout(callback, ms) as unknown as number,
  clearTimer: (id) => clearTimeout(id),
};

function clampInterval(ms: number): number {
  if (ms < BATCH_INTERVAL_MIN_MS) return BATCH_INTERVAL_MIN_MS;
  if (ms > BATCH_INTERVAL_MAX_MS) return BATCH_INTERVAL_MAX_MS;
  return ms;
}

export function createBatchScheduler(options: BatchSchedulerOptions): BatchScheduler {
  const { totalBatches, onBatch, onComplete, onError, reducedMotion = false, clock = realClock } = options;
  const interval = clampInterval(options.intervalMs ?? DEFAULT_BATCH_INTERVAL_MS);

  let drawn = 0;
  let running = false;
  let done = false;
  let started = false;
  let timerId: number | null = null;

  const progress = (): BatchProgress => ({ drawnBatches: drawn, totalBatches, done });

  const finish = (): void => {
    running = false;
    done = true;
    if (onComplete) onComplete();
  };

  // 畫一批；成功回 true、拋錯回 false（已收尾並通知 onError，drawn 不進位——該批未成功）。
  const drawOne = (index: number): boolean => {
    try {
      onBatch(index);
      return true;
    } catch (error) {
      running = false;
      timerId = null;
      if (onError) onError(error);
      return false;
    }
  };

  // 畫下一批：畫完就收尾，還有就排下一拍。第一批在 start 時同步走一次（即時回饋）。
  const emitNext = (): void => {
    timerId = null;
    if (drawn >= totalBatches) {
      finish();
      return;
    }
    if (!drawOne(drawn)) return;
    drawn += 1;
    if (drawn >= totalBatches) {
      finish();
      return;
    }
    timerId = clock.setTimer(emitNext, interval);
  };

  // 減少動態：一次到位——同步把每一批畫掉，完全不排計時器（某批拋錯即停在該批）。
  const emitAllAtOnce = (): void => {
    while (drawn < totalBatches) {
      if (!drawOne(drawn)) return;
      drawn += 1;
    }
    finish();
  };

  return {
    start() {
      if (started) return;
      started = true;
      running = true;
      if (reducedMotion) emitAllAtOnce();
      else emitNext();
    },
    stop() {
      if (timerId !== null) {
        clock.clearTimer(timerId);
        timerId = null;
      }
      running = false;
      return progress();
    },
    progress,
    isRunning: () => running,
  };
}
