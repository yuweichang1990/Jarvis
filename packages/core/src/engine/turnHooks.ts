// 回呼隔離（審查 G1-4）：onProgress／onReplyDelta 是 UI 掛的旁聽 hook，丟例外不得
// 毀掉整輪——尤其可能發生在 commit 之後，會把已成功的一輪偽裝成失敗。這裡把兩個
// hook 都包上 try/catch：接住例外、每輪至多記一次 progress_hook_error、照常繼續。
// 從 index.ts 純搬移，行為不變。

import { mask } from "./engineContext";
import type { TurnInput, TurnStep } from "./types";

export function isolateTurnHooks(
  input: TurnInput,
  log: (event: string, detail: string) => void,
): { onProgress: (step: TurnStep) => void; onReplyDelta?: (delta: string) => void } {
  let logged = false;
  const guard = <A>(fn: ((arg: A) => void) | undefined): ((arg: A) => void) | undefined => {
    if (fn === undefined) return undefined;
    return (arg: A) => {
      try {
        fn(arg);
      } catch (e) {
        if (logged) return;
        logged = true;
        log("progress_hook_error", mask(String(e)));
      }
    };
  };
  return {
    onProgress: guard<TurnStep>(input.onProgress) ?? (() => undefined),
    onReplyDelta: guard<string>(input.onReplyDelta),
  };
}
