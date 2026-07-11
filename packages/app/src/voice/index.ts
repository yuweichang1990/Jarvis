// VoiceInput（T-27）：按住說話。正典三函式見 03-interfaces §4.4；元件與轉接層見各檔檔頭。
// 清洗不在這裡：口述文字進對話前由引擎過 Sanitize（不變式 15），no-bypass 登記制的
// voice-input 入口收口點是 packages/core/src/engine/index.ts（見 tools/arch-guardrails/
// sanitizeEntries.ts 的登記表說明）。
export { createVoiceInput } from "./createVoiceInput";
export {
  capacitorSpeechPort,
  pickSpeechPort,
  webSpeechPort,
  type CapacitorSpeechPluginLike,
  type WebSpeechRecognitionLike,
  type WebSpeechWindowLike,
} from "./adapters";
export { isSwipeCancel } from "./swipeCancel";
export { VoiceInputButton, type VoiceInputButtonProps } from "./VoiceInputButton";
export {
  AUTO_SEND_BUFFER_MS,
  SWIPE_CANCEL_THRESHOLD_PX,
  VOICE_COPY,
  VoiceUnavailableError,
  type SpeechPort,
  type SpeechSessionHandlers,
  type VoiceClock,
  type VoiceEvent,
  type VoiceInputApi,
  type VoiceInputButtonHandle,
  type VoiceUnavailableReason,
} from "./types";
