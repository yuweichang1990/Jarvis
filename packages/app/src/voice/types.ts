// VoiceInput（T-27）對外型別與文案。
//
// 白話：這裡定義「按住說話」跟外界打交道的形狀——
//   1. 正典三函式的事件與 API 形狀（VoiceEvent／VoiceInputApi，03-interfaces §4.4）；
//   2. 底層語音埠（SpeechPort，注入介面：iPad 原生外掛與桌機 Web Speech 各寫一個轉接，
//      測試給假件——同 key-vault 的 KeychainPluginLike 先例，app 不直接 import 外掛套件）；
//   3. 失敗形狀（VoiceUnavailableError：權限被拒、辨識失敗、裝置不支援——fail-closed 退打字）；
//   4. 元件的把手與時鐘注入形狀。
// VoiceInput 不做清洗：口述文字進對話前由引擎過 Sanitize（不變式 15，02-components §3.11）。

/** 辨識事件：partial 是按住期間的逐字更新，final 是放開後的定稿文字。 */
export interface VoiceEvent {
  kind: "partial" | "final";
  text: string;
}

/** 正典三函式（03-interfaces §4.4）。由 createVoiceInput(port) 產生。 */
export interface VoiceInputApi {
  startListening(lang: "zh-TW"): AsyncIterable<VoiceEvent>;
  stopListening(): Promise<void>;
  isAvailable(): Promise<boolean>;
}

/** 底層語音埠回報事件的方式。 */
export interface SpeechSessionHandlers {
  /** 每段辨識稿更新（累積稿，不是增量片段）。 */
  onText(text: string): void;
  /** 辨識服務中途失敗。 */
  onError(err: unknown): void;
}

/**
 * 底層語音埠（注入介面）：iPad 原生外掛與桌機 Web Speech 各自轉接成這個形狀。
 * begin／end 對應「按住／放開」；權限與可用性偵測獨立成兩個方法，讓 UI 能在
 * 按下之前決定顯不顯示語音鍵。
 */
export interface SpeechPort {
  available(): Promise<boolean>;
  /** 確保有辨識與麥克風權限；回 false 表示被拒（fail-closed，不重複糾纏）。 */
  ensurePermission(): Promise<boolean>;
  begin(lang: string, handlers: SpeechSessionHandlers): Promise<void>;
  end(): Promise<void>;
}

/** 語音不可用的三種原因；UI 據此決定「提示後照常」或「語音鍵降級隱藏」。 */
export type VoiceUnavailableReason = "permission-denied" | "recognition-failed" | "not-available";

/** 權限被拒或辨識服務失敗時丟出（03-interfaces §4.4 錯誤行為）；UI 白話提示並退回打字。 */
export class VoiceUnavailableError extends Error {
  readonly reason: VoiceUnavailableReason;

  constructor(reason: VoiceUnavailableReason, message?: string) {
    super(message ?? `voice unavailable: ${reason}`);
    this.name = "VoiceUnavailableError";
    this.reason = reason;
  }
}

/** 可注入時鐘（緩衝計時用），與 CanvasHost 的 batchScheduler 同形狀慣例。 */
export interface VoiceClock {
  now(): number;
  setTimer(fn: () => void, ms: number): number;
  clearTimer(id: number): void;
}

/** 元件命令式把手：緩衝期內點一下輸入框 → 呼叫這個取消自動送出、進入手動編輯。 */
export interface VoiceInputButtonHandle {
  cancelPendingAutoSend(): void;
}

/**
 * 「放開自動送出」的緩衝毫秒數。暫定值——要幾秒才「攔得住又不嫌煩」屬真機調參
 * （02-experience §9 開放問題 5），先給常數並可由 props 覆寫。
 */
export const AUTO_SEND_BUFFER_MS = 1500;

/** 上滑取消的位移門檻（像素）。可覆寫，真機調參。 */
export const SWIPE_CANCEL_THRESHOLD_PX = 60;

/**
 * 語音文案（zh-TW 白話、不宣告模式切換；主 agent 驗收口吻）。
 * recognitionFailed 逐字取自 05-flows §3.f 的對話台詞；permissionDenied 與其餘幾句
 * 是依該節「引導到系統設定、語音鍵降級隱藏」等舞台指示撰寫的文案（該段是舞台指示、
 * 非逐字腳本），措辭以本檔為正。
 */
export const VOICE_COPY = {
  /** 大圓鍵的無障礙名稱。 */
  holdToTalk: "按住說話",
  /** 按住中的狀態提示。 */
  listening: "聽著呢，講完放開就好",
  /** 辨識整段失敗（fail-closed：可再說一次或用打的，語音鍵照常）。 */
  recognitionFailed: "這段我沒聽清楚，可以再說一次或用打的。",
  /** 麥克風或辨識權限被拒（語音鍵降級隱藏，輸入列仍可打字）。 */
  permissionDenied: "要用說的，需要先到系統設定開啟麥克風與語音辨識權限；現在先用打的也行。",
  /** 上滑取消的即時提示。 */
  slideToCancel: "上滑取消",
} as const;
