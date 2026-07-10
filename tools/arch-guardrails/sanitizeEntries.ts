// No-bypass 架構防線（T-11）：斷言所有「不可信文字」進入模型前，都收口在唯一受認可的
// 清洗通道 packages/core/src/sanitize.ts。這是一份新增檔案，刻意不動既有的 rules.ts／
// rules.test.ts／scanRepo.ts（那三個檔案管的是另外三條依賴方向紀律）。
//
// 白話設計說明（為什麼是這個形狀）：
// 02-components.md §3.5 列出五個不可信文字入口——使用者打字、語音轉出文字、貼入的外部
// 長文、場景元素裡的文字（經 readScene 回流）、畫布截圖通道的前置安檢。但在目前的
// monorepo 骨架階段（T-15 DialogueLoopEngine 與 T-17 SceneBridge 都還「待做」），這五個
// 入口對應的實際程式碼都還不存在——如果照搬 Python 版 test_no_bypass.py 那種「掃描已存在
// 的模組、檢查 import＋呼叫」的純粹被動掃描法，現在會是「什麼都掃不到、全部空白通過」，
// 等於沒檢查到任何東西卻回報全綠，是假的安全感。
//
// 這裡改用「入口清單註冊制」＋「掃描器有牙齒」兩件事合起來：
//   1. UNTRUSTED_TEXT_ENTRIES 是一份顯式登記表，把五個入口各自對應到「未來會落地的檔案
//      路徑」。這個 registry 本身就是可稽核的文件——任何人看這個檔案就能查到每個入口未來
//      該收口在哪裡。
//   2. checkUntrustedTextEntries() 掃描給定的原始碼樹：
//      - 若入口對應的檔案還不存在，狀態記為 "pending"（誠實的「還沒到能檢查的階段」，
//        不是假裝通過）。
//      - 若檔案存在但仍帶有腳手架標記常數（`export const XXX_SCAFFOLD = true`，
//        T-03 訂下的腳手架慣例，見 packages/core/src/*.ts 與 packages/app/src/*/index.ts
//        現有的 ENGINE_SCAFFOLD、SCENE_BRIDGE_SCAFFOLD 等），同樣是 "pending"。
//      - 標記一旦消失，就視為「真實實作已經落地」——不管實作者把函式取名 runTurn 還是
//        runDialogueTurn，一律要求該檔案同時 import 且呼叫 sanitize(...)；沒有就是
//        "violation"。
//
// 為什麼判斷依據是「腳手架標記消失」而不是「特定函式名出現」：後者的判斷方向會讓真正
// 的漏洞悄悄躲過——如果登記表寫死 ownerSymbol 是 "runTurn"，但 T-15 實作者把函式取名
// "runDialogueTurn"，一支已經在收使用者文字、卻完全沒接 sanitize 的真實模組會因為
// "找不到叫 runTurn 的函式" 被誤判為「還是腳手架」而永遠停在 pending、永遠綠燈——
// 守門機制在最關鍵的時刻悄悄失效，而且沒有任何紅燈提醒。反過來，用「腳手架標記是否還
// 在」當判準，不管未來函式怎麼命名，只要腳手架標記一撤掉就會被納入 import／call 檢查，
// 名字對不對只是 detail 訊息裡的輔助資訊，不影響判定本身。
// 這樣設計的好處：T-15、T-17 落地的那天，「不改這份測試」本身就會自動開始真的把關——
// 不需要記得回來補寫檢查，測試會隨著程式碼長出來而自然生效。下方 sanitizeEntries.test.ts
// 用合成 fixture 證明 violation／wired／pending 三種狀態的判定邏輯都確實有牙齒，包括
// 「函式名跟登記表不同」這種一開始會誤判的情境。

import type { SourceFile } from "./rules";

export interface UntrustedTextEntry {
  /** 入口的簡短代號，對應 spec/02-components.md §3.5 的分類。 */
  readonly id: string;
  /** 白話描述：這是什麼樣的不可信文字、從哪裡來。 */
  readonly description: string;
  /** 這個入口的規格出處，方便回頭核對。 */
  readonly specRef: string;
  /** 未來實作會落在哪個檔案（repo-root 相對路徑，一律 POSIX 斜線）。 */
  readonly ownerFile: string;
  /**
   * 預期的實作函式名稱——僅供 detail 訊息與文件參考用的輔助資訊，**不是**判斷腳手架
   * 或違規的依據（判準是腳手架標記是否還在，見檔頭說明；理由：函式名稱是實作細節，
   * 未來實作者可能取不同名字，用它當判準會讓守門機制悄悄失效）。
   */
  readonly ownerSymbolHint: string;
}

/**
 * 五個入口——與 02-components.md §3.5「新形態收口五個文字入口」逐字對應。前三項（打字、
 * 語音、貼入長文）在架構上收斂成同一個呼叫點：DialogueLoopEngine.runTurn 的第一步
 * （03-interfaces.md §3.7 五步狀態機第 1 步：把 userText 過 sanitize）；語音與貼入文字都是
 * 「使用者輸入 userText 的不同來源」，不是各自獨立的呼叫點（VoiceInput 本身明訂「不做清洗」
 * ——03-interfaces.md §4.4：口述文字進對話前由引擎過 Sanitize，即不變式 15）。後兩項
 * （場景元素文字、截圖通道前置安檢）同樣收斂成一個呼叫點：SceneBridge.readScene——
 * readScene 逐元素文字過 sanitize 打的 injection_suspect 旗標，正是截圖通道護欄要看的
 * 判斷依據（03-interfaces.md §7 錯誤與保底總表：「場景元素文字命中注入樣式…本輪禁用
 * 截圖通道」）。五個入口、兩個實際呼叫點，如實反映在下面的登記表裡，不虛報成五個檔案。
 */
export const UNTRUSTED_TEXT_ENTRIES: readonly UntrustedTextEntry[] = [
  {
    id: "typed-input",
    description: "使用者在 ChatPanel 打字輸入的文字",
    specRef: "02-components.md §3.5；03-interfaces.md §3.7 五步狀態機第 1 步",
    ownerFile: "packages/core/src/engine/index.ts",
    ownerSymbolHint: "runTurn",
  },
  {
    id: "voice-input",
    description:
      "VoiceInput 語音辨識轉出、經 ChatPanel 確認送出的文字（不變式 15：口述文字也是不可信輸入）",
    specRef: "02-components.md §3.5；03-interfaces.md §4.4",
    ownerFile: "packages/core/src/engine/index.ts",
    ownerSymbolHint: "runTurn",
  },
  {
    id: "pasted-external-text",
    description: "貼入 ChatPanel 輸入框的外部長文（走與打字相同的 userText 路徑）",
    specRef: "02-components.md §3.5",
    ownerFile: "packages/core/src/engine/index.ts",
    ownerSymbolHint: "runTurn",
  },
  {
    id: "scene-element-text",
    description: "畫布元素裡的文字，經 SceneBridge.readScene 回流",
    specRef: "02-components.md §3.5、§3.8；03-interfaces.md §4.1",
    ownerFile: "packages/app/src/scene-bridge/index.ts",
    ownerSymbolHint: "readScene",
  },
  {
    id: "screenshot-channel-gate",
    description: "畫布截圖通道前置安檢：readScene 逐元素文字若命中 injection_suspect，本輪禁用截圖",
    specRef: "02-components.md §3.5；03-interfaces.md §7 錯誤與保底總表",
    ownerFile: "packages/app/src/scene-bridge/index.ts",
    ownerSymbolHint: "readScene",
  },
];

export type EntryCheckStatus = "pending" | "wired" | "violation";

export interface EntryCheckResult {
  readonly entryId: string;
  readonly status: EntryCheckStatus;
  readonly detail: string;
}

const SANITIZE_IMPORT_PATTERN = /(?:from\s+["'][^"']*\/sanitize["']|import\s+["'][^"']*\/sanitize["'])/;
const SANITIZE_CALL_PATTERN = /\bsanitize\s*\(/;

/**
 * T-03 訂下的腳手架慣例：每個佔位檔都匯出一個 `XXX_SCAFFOLD = true` 常數（例如
 * ENGINE_SCAFFOLD、SCENE_BRIDGE_SCAFFOLD），除此之外不含任何其他邏輯。用這個結構特徵
 * 判斷「這份檔案還是不是腳手架」，而不是用登記表裡的 ownerSymbolHint 去比對特定函式名——
 * 標記是這個 repo 唯一穩定、不隨實作者命名習慣變動的信號。
 */
const SCAFFOLD_MARKER_PATTERN = /\bexport\s+const\s+\w*_SCAFFOLD\s*=\s*true\b/;

/**
 * 掃描給定的原始碼樹（見 scanRepo.ts 的 SourceFile 形狀），逐一核對五個登記入口。
 * 純函式：只讀 files 陣列，不碰檔案系統本身（磁碟讀取交給呼叫端的 scanRepo）。
 *
 * 判定順序：檔案不存在 → pending；檔案存在但仍帶腳手架標記 → pending；標記消失（不論
 * 檔案裡的函式叫什麼名字）→ 進入 import／call 檢查，沒接上 sanitize 就是 violation。
 */
export function checkUntrustedTextEntries(files: readonly SourceFile[]): EntryCheckResult[] {
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const results: EntryCheckResult[] = [];

  for (const entry of UNTRUSTED_TEXT_ENTRIES) {
    const content = byPath.get(entry.ownerFile);
    if (content === undefined) {
      results.push({
        entryId: entry.id,
        status: "pending",
        detail: `${entry.ownerFile} 尚未建立（腳手架階段，尚未到能檢查的時候）`,
      });
      continue;
    }

    if (SCAFFOLD_MARKER_PATTERN.test(content)) {
      results.push({
        entryId: entry.id,
        status: "pending",
        detail: `${entry.ownerFile} 仍帶腳手架標記（*_SCAFFOLD），尚未到能檢查的時候`,
      });
      continue;
    }

    const importsSanitize = SANITIZE_IMPORT_PATTERN.test(content);
    const callsSanitize = SANITIZE_CALL_PATTERN.test(content);
    if (importsSanitize && callsSanitize) {
      results.push({
        entryId: entry.id,
        status: "wired",
        detail: `${entry.ownerFile} 腳手架標記已消失（視為真實實作）且已 import 並呼叫 sanitize(...)`,
      });
    } else {
      results.push({
        entryId: entry.id,
        status: "violation",
        detail:
          `${entry.ownerFile} 腳手架標記已消失（視為真實實作，預期函式名參考：` +
          `${entry.ownerSymbolHint}）卻未接上 sanitize（import=${importsSanitize}, call=${callsSanitize}）`,
      });
    }
  }

  return results;
}
