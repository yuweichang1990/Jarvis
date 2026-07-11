// 共用測試腳手架：ChatPanel 元件測試用的兩種假引擎（ChatTurnRunner）。
//   - scriptedRunner：把給定事件依序吐出（每個事件排一個微任務，讓 React 有機會 flush），
//     適合只關心「最終渲染結果」的測試。
//   - makeControllableRunner：測試手動 push 事件、close 收尾，用來觀察串流的中間狀態
//     （逐段增量渲染、回合進行中鎖送出鍵）。
import type { ChatTurnEvent, ChatTurnRunner } from "../../src/ui/chatPanelTypes";

/** 腳本化假引擎：依序吐出 events，每段前讓出一個微任務。 */
export function scriptedRunner(events: ChatTurnEvent[]): ChatTurnRunner {
  return async function* () {
    for (const event of events) {
      await Promise.resolve();
      yield event;
    }
  };
}

export interface ControllableRunner {
  runner: ChatTurnRunner;
  /** 推一個事件給正在跑的那一輪（若無人等待就先排隊）。 */
  push(event: ChatTurnEvent): void;
  /** 結束串流（相當於送出 done 之後關閉迭代器）。 */
  close(): void;
  /** 面板傳進來的 AbortSignal（驗卸載時是否被 abort）。 */
  signal(): AbortSignal | undefined;
  /** 迭代器 next() 被拉取的次數（驗卸載後不再被拉）。 */
  pullCount(): number;
}

/** 可控假引擎：以 push/close 手動驅動一個 async 迭代器，好在斷言之間停住觀察中間狀態。 */
export function makeControllableRunner(): ControllableRunner {
  const queue: ChatTurnEvent[] = [];
  const waiters: ((result: IteratorResult<ChatTurnEvent>) => void)[] = [];
  let closed = false;
  let capturedSignal: AbortSignal | undefined;
  let pulls = 0;

  const iterable: AsyncIterable<ChatTurnEvent> = {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<ChatTurnEvent>> {
          pulls += 1;
          if (queue.length > 0) return Promise.resolve({ value: queue.shift()!, done: false });
          if (closed) return Promise.resolve({ value: undefined as never, done: true });
          return new Promise((resolve) => waiters.push(resolve));
        },
        // for-await 在 break 時呼叫 return()（而非 next()），故 pullCount 只反映真正的拉取。
        return(): Promise<IteratorResult<ChatTurnEvent>> {
          return Promise.resolve({ value: undefined as never, done: true });
        },
      };
    },
  };

  return {
    runner: (_request, signal) => {
      capturedSignal = signal;
      return iterable;
    },
    push(event) {
      const waiter = waiters.shift();
      if (waiter) waiter({ value: event, done: false });
      else queue.push(event);
    },
    close() {
      closed = true;
      let waiter: ((result: IteratorResult<ChatTurnEvent>) => void) | undefined;
      while ((waiter = waiters.shift())) waiter({ value: undefined as never, done: true });
    },
    signal: () => capturedSignal,
    pullCount: () => pulls,
  };
}
