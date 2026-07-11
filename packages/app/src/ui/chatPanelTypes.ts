// ChatPanel（T-21）對外型別與文案。獨立一檔，讓 ChatPanel.tsx 與 useChatTurns.ts 共用又不互引成環。
//
// 白話：這裡定義「對話面板」跟外界打交道的三種形狀——
//   1. 怎麼把「跑一輪」這件事交給引擎（ChatTurnRunner，注入介面，測試給假件）；
//   2. 一則訊息長什麼樣（ChatMessageView，畫面用的視圖模型）；
//   3. 語音（T-27）要怎麼把辨識稿塞進輸入框（ChatPanelHandle）。
// 面板本身不含方法論邏輯、不直接呼叫模型——那是引擎的事（02-components §3.12）。

/** 跑一輪要傳給引擎的東西：使用者這句話，外加「畫布自上輪是否有變」的提示。 */
export interface ChatTurnRequest {
  userText: string;
  canvasChanged?: boolean;
}

/**
 * 一輪的事件流。面板對這個流「增量渲染」：每來一段 reply_delta 就接到目前這則 AI 訊息尾巴，
 * warning 附掛在訊息下方如實提醒，error 走 fail-closed 通知，done 收尾。
 *
 * 註（與引擎的接法）：T-15 的 runTurn 回傳的是「定稿後」的整段回覆（紀律檢查可能改寫、
 * 或退保底問句），不是模型的原始逐字流——所以真引擎的接線層（app 組裝層）會把定稿回覆當
 * 一段 reply_delta 吐出。面板不在意來幾段：一段就整段顯示，多段就逐段長出來。
 */
export interface ChatTurnEvent {
  kind: "reply_delta" | "warning" | "error" | "done";
  replyDelta?: string;
  warnings?: string[];
  errorMessage?: string;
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
}

/** 命令式把手：語音（T-27）放開後呼叫 fillPendingText 把辨識稿填進輸入框等使用者確認。 */
export interface ChatPanelHandle {
  /** 把待確認文字填進輸入框（不自動送出——BYOK 下每次誤送都是真金白銀，預設手動確認）。 */
  fillPendingText(text: string): void;
}

/**
 * 狀態與 fail-closed 文案（zh-TW 白話、不宣告模式切換）。
 * 主 agent 已定稿（2026-07-10）：thinkingPill、turnError 照現值保留，placeholder 改為現值。
 * streamBroken 為 M2 新增的「沒接完」註記，沿用同一口吻（照實說沒接完、保住已收內容）。
 */
export const CHAT_COPY = {
  /** AI 回合中的狀態藥丸。 */
  thinkingPill: "jarvis 思考中…",
  /** 模型呼叫失敗、整段沒接到內容時的 fail-closed 通知（§6 邊界情境）。 */
  turnError: "這句沒送成，你的話我留著，稍後可以再送一次。",
  /** 已收到部分內容後串流才斷：附在已收文字後的白話註記（M2）。 */
  streamBroken: "（這段沒接完，後面斷了。）",
  /** 輸入框佔位提示。 */
  placeholder: "說說你的想法…",
} as const;
