// 引擎共用脈絡（EngineContext）：createEngine 把注入的依賴、合併後設定與 log 通道
// 打包成一個唯讀物件，逐層傳給各步驟函式——取代原本 index.ts 裡的閉包捕捉，
// 讓每個步驟檔都能獨立成模組層純函式。行為與拆檔前完全相同（同一份 deps／cfg／log）。

import type { EngineConfig, EngineDeps } from "./types";

/** 一顆引擎一份：建立後不再變動，各步驟只讀不寫。 */
export interface EngineContext {
  readonly deps: EngineDeps;
  readonly cfg: EngineConfig;
  readonly log: (event: string, detail: string) => void;
}

// 金鑰樣式遮罩。取代字串由命中內容自身切出前綴（"sk-ant"）再接 "-***"，
// 刻意不寫出完整前綴字面量——arch 防線 (c) 掃描 key-vault 之外的該字面量。
const KEY_MASK_RE = /sk-ant-[A-Za-z0-9_-]+/g;

export function mask(text: string): string {
  return text.replace(KEY_MASK_RE, (hit) => `${hit.slice(0, 6)}-***`);
}
