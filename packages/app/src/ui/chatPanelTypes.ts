// ChatPanel（T-21）對外型別與文案。獨立一檔，讓 ChatPanel.tsx 與 useChatTurns.ts 共用又不互引成環。
//
// 白話：這裡定義「對話面板」跟外界打交道的三種形狀——
//   1. 怎麼把「跑一輪」這件事交給引擎（ChatTurnRunner，注入介面，測試給假件）；
//   2. 一則訊息長什麼樣（ChatMessageView，畫面用的視圖模型）；
//   3. 語音（T-27）要怎麼把辨識稿塞進輸入框（ChatPanelHandle）。
// 面板本身不含方法論邏輯、不直接呼叫模型——那是引擎的事（02-components §3.12）。

import type { TurnStep } from "jarvis-core/src/engine";
import type { Handedness } from "./settingsTypes";

export type { TurnStep };

/** 跑一輪要傳給引擎的東西：使用者這句話，外加「畫布自上輪是否有變」的提示。 */
export interface ChatTurnRequest {
  userText: string;
  canvasChanged?: boolean;
  /**
   * F3b「就畫」（熟手快車道，決策 2026-07-15 expert-fast-lane）：這一輪跳過門檻判斷、
   * 直接查表選圖（引擎的 forceDraw；ADR-1 選圖仍在 LLM 之外）。選填、不帶照舊。
   */
  forceDraw?: boolean;
  /**
   * F3b「先別畫」：上一輪剛把交付的圖放著，這一輪回到續問（引擎的 parkedPause）。
   * 由組裝層在停車後的下一輪帶一次。選填、不帶照舊。
   */
  parkedPause?: boolean;
}

/**
 * 一輪的事件流。面板對這個流「增量渲染」：每來一段 reply_delta 就接到目前這則 AI 訊息尾巴，
 * warning 附掛在訊息下方如實提醒，error 走 fail-closed 通知，done 收尾。
 *
 * 註（與引擎的接法，決策 2026-07-12 streaming-optimistic-display）：reply_delta 現在是
 * 真逐字串流——感知回覆的字「樂觀顯示」即時上畫；引擎定稿（紀律檢查可能改寫、或退保底）
 * 之後由接線層（turnDriver）對稿：定稿以已顯示文字開頭就補差額 delta，不一致就發
 * reply_replace 整段替換。step 事件是五步進度（進度膠囊據此換句）。
 */
export interface ChatTurnEvent {
  kind: "reply_delta" | "warning" | "error" | "done" | "action" | "step" | "reply_replace";
  replyDelta?: string;
  /** 五步進度（kind "step"）：進度膠囊據此換句（stepCapsule.ts 的 stepLabel）。 */
  step?: TurnStep;
  /**
   * 定稿全文（kind "reply_replace"）：樂觀顯示的暫定稿被紀律改寫或退保底時，
   * 整泡換成這段定稿（不是接在尾巴）。
   */
  replyText?: string;
  warnings?: string[];
  errorMessage?: string;
  /**
   * 錯誤細分碼（app 組裝層的翻譯咽喉標上）：目前只有 "key_missing"——還沒有可用金鑰，
   * 面板據此渲染「去設定頁放金鑰」的引路按鈕（缺金鑰溫柔引路，決策 2026-07-12）。
   */
  errorCode?: "key_missing";
  /**
   * 行動晶片事件（kind "action"）：在目前這則訊息下方附一顆真的按鈕。
   * 目前唯一用途是費用超限的「再花約 5 美元繼續」（決策 2026-07-12 cost-chip-parameters）。
   */
  action?: ChatMessageAction;
  /**
   * 本輪剛交付一張圖（kind "done" 才帶；F3b，決策 2026-07-15 expert-fast-lane）：
   * 引擎的 TurnResult.diagramDelivered 經接線層原樣掛在收尾的 done 事件上，
   * 讓面板決定「先別畫」接棒鍵要不要亮——只有剛交付過的圖才有「先放著」可言。
   * 沒交付圖的輪、超限攔停輪、中止輪都不帶（面板據此隱藏該鍵）。
   */
  diagramDelivered?: boolean;
}

/**
 * 訊息下方的行動晶片（chip）。id 是機器識別碼，面板按下時把整顆 action 轉呼叫 onAction，
 * 由 app 組裝層決定做什麼；"raise-soft-limit" ＝ 調高單場費用軟上限並續送被擋的那句話。
 */
export interface ChatMessageAction {
  id: "raise-soft-limit";
  /** 晶片上的字（拍板文案見 CHAT_COPY.raiseLimitChip）。 */
  label: string;
  /**
   * 這顆晶片的身分鍵（app 組裝層蓋上，一顆一鍵）：多句話先後被擋、畫面上同時掛著
   * 好幾顆晶片時，按哪顆就續送「那顆自己綁的那句話」——不是最新那句
   * （審查修正 2026-07-13）。面板不解讀內容，原樣帶回 onAction。
   */
  stashKey?: string;
}

/**
 * 跑一輪的注入介面：app 組裝層以真引擎實作，元件測試給假件。
 * 第二參數 signal 讓面板卸載時能真掐斷上游串流（面板 abort，真接線由組裝層轉給 SDK
 * 的 AbortSignal；假引擎驗 signal 有被觸發即可）。選填，不接也能跑。
 */
export type ChatTurnRunner = (
  request: ChatTurnRequest,
  signal?: AbortSignal,
) => AsyncIterable<ChatTurnEvent>;

/** 一則訊息的畫面視圖。text 一律當純文字渲染（不 innerHTML），天然防 XSS。 */
export interface ChatMessageView {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** AI 訊息還在串流中（顯示中的那一則）。 */
  streaming?: boolean;
  /** 這則是 fail-closed 的錯誤通知（整段沒接到內容時才用）。 */
  error?: boolean;
  /** 已收到部分內容後串流才斷：保留已收文字，另標「沒接完」，不整段當完整答案。 */
  interrupted?: boolean;
  /** 引擎如實帶出的警告（例：這輪 session 沒存成）。 */
  warnings?: string[];
  /** 缺金鑰通知（errorCode "key_missing"）：這則要附「去設定頁放金鑰」引路按鈕。 */
  needsKey?: boolean;
  /** 附掛在這則訊息下方的行動晶片（例：費用超限的「再花約 5 美元繼續」）。 */
  actions?: ChatMessageAction[];
}

export interface ChatPanelProps {
  /** 跑一輪的注入介面（真引擎接線在 app 組裝層；測試給假件）。 */
  runTurn: ChatTurnRunner;
  /** 送出時是否附「畫布已變」提示；由呼叫端（CanvasHost 綁定的組裝層）決定，預設否。 */
  canvasChanged?: boolean;
  /** 初始訊息（例：開場白）。 */
  initialMessages?: ChatMessageView[];
  /** 取時間毫秒（IME 同窗判定用）；預設 Date.now，測試可注入假時鐘。 */
  now?: () => number;
  /** 缺金鑰通知的引路按鈕轉呼叫（app 組裝層接開設定浮層）；不接就不顯示按鈕。 */
  onOpenSettings?: () => void;
  /**
   * 行動晶片按下的轉呼叫（app 組裝層接「調高費用上限＋原句續送」）；
   * 不接就不顯示晶片——按了沒反應的死按鈕比沒有更糟（同 onOpenSettings 的原則）。
   * 回傳值＝這次按壓有沒有被「吃下」：明確回 false ＝ 沒吃下（例：上一輪還在跑、
   * 續送被防重送閘擋下），晶片保持可按、等使用者再按一次；true 或沒回傳＝已消耗，
   * 晶片按過即失效。預設當「已消耗」是 fail-closed 方向——寧可少送一次，
   * 也不讓晶片變成可以連按加檔的漏洞（審查修正 2026-07-13）。
   */
  onAction?: (action: ChatMessageAction) => boolean | void;
  /**
   * 慣用手（＝握筆手）：left 時輸入列鏡像（送出鍵換到左側，落在非握筆側）。
   * 純版面、不改行為（決策 2026-07-12 revoke-theme-exemption 第 4 條）。預設 right。
   */
  handedness?: Handedness;
}

/** 命令式把手：語音（T-27）放開後呼叫 fillPendingText 把辨識稿填進輸入框等使用者確認。 */
export interface ChatPanelHandle {
  /** 把待確認文字填進輸入框（不自動送出——BYOK 下每次誤送都是真金白銀，預設手動確認）。 */
  fillPendingText(text: string): void;
  /**
   * 直接送出一句話（走既有 send 與防重送閘）。給缺金鑰引路的「驗鑰通過自動續送」用——
   * 那句話是使用者先前已明確按過送出的指令，延遲執行一次不違反「絕不自動重試」護欄
   * （決策 2026-07-12 key-onboarding-auto-resume）。
   * 回傳「這次有沒有真的送出去」：false ＝ 被閘擋下（空白句或上一輪還在跑）。
   * 呼叫端據此決定暫存要不要清——沒送成就別清，話不能無聲弄丟（審查修正 2026-07-13）。
   */
  sendText(text: string): boolean;
}

/**
 * 狀態與 fail-closed 文案（zh-TW 白話、不宣告模式切換）。
 * 主 agent 已定稿（2026-07-10）：thinkingPill、turnError 照現值保留，placeholder 改為現值。
 * streamBroken 為 M2 新增的「沒接完」註記，沿用同一口吻（照實說沒接完、保住已收內容）。
 */
export const CHAT_COPY = {
  /**
   * AI 回合中的狀態藥丸——保底句（保留不退役）：step 事件還沒到、或上游不發五步進度時
   * 顯示這句；一旦有 step 事件，換 stepCapsule.ts 的拍板句（決策 2026-07-12
   * streaming-optimistic-display）。
   */
  thinkingPill: "jarvis 思考中…",
  /** 模型呼叫失敗、整段沒接到內容時的 fail-closed 通知（§6 邊界情境）。 */
  turnError: "這句沒送成，你的話我留著，稍後可以再送一次。",
  /** 已收到部分內容後串流才斷：附在已收文字後的白話註記（M2）。 */
  streamBroken: "（這段沒接完，後面斷了。）",
  /** 輸入框佔位提示。 */
  placeholder: "說說你的想法…",
  /** 缺金鑰通知（拍板文案，決策 2026-07-12 key-onboarding-auto-resume）。 */
  keyMissing:
    "你的話我留著了。不過還沒有金鑰（API key），我還不能開始想——先去設定頁放一把，回來我就接著聊。",
  /** 缺金鑰通知的引路按鈕文字。 */
  keyMissingAction: "去設定頁放金鑰",
  /**
   * 費用晶片文案（拍板，決策 2026-07-12 cost-chip-parameters）：
   * 按一下＝使用者明確點頭——單場軟上限加 5 美元，被擋的那句話自動續送一次。
   */
  raiseLimitChip: "再花約 5 美元繼續",
  /**
   * 估價失敗的超限輪（fail-closed，審查修正 2026-07-13）：這時「再花約 5 美元」
   * 是永遠兌現不了的承諾（估不出花費，上限加多少都一樣被擋），所以不長晶片，
   * 改用這句如實說明；語氣安靜、給出兩條真的走得通的路。
   */
  costEstimateBroken:
    "這場的費用估不出來，保險起見先停在這裡。重開這場會重新計費；如果要硬繼續，去設定頁把上限調高。",
  /**
   * 自動續送被防重送閘擋下（上一輪還在跑）的提示：話沒丟，之後再觸發一次就會送
   * （晶片路徑＝晶片保持可按，再按一次；驗鑰路徑＝再驗一次鑰）。
   */
  resendBlocked: "上一句還在跑。你的話我留著，等這輪說完再試一次就會送出。",
  /**
   * F3b 熟手快車道雙鍵（決策 2026-07-15 expert-fast-lane）：兩顆低調接棒鍵，
   * 視覺次於送出鍵、不搶新手注意。「就畫」常駐；「先別畫」只在剛交付過一張圖後才出現。
   */
  justDrawLabel: "就畫",
  dontDrawLabel: "先別畫",
  /** 按「先別畫」後在鍵下方逐字回饋的一句話（安靜、不宣告模式）。 */
  dontDrawAck: "好，圖先放著，我們繼續聊。",
} as const;
