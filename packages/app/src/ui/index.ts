// UI components (T-03 起腳手架)。ChatPanel（T-21）與 CanvasHost（T-22）已落地；
// FileCabinet（T-23）與 Settings（T-24）並行中，落地後於下方補匯出。
export const UI_SCAFFOLD = true;

// ChatPanel（T-21）：對話面板。
export { ChatPanel } from "./ChatPanel";
export type {
  ChatMessageView,
  ChatPanelHandle,
  ChatPanelProps,
  ChatTurnEvent,
  ChatTurnRequest,
  ChatTurnRunner,
} from "./chatPanelTypes";

// CanvasHost（T-22）：畫布宿主。
export { CanvasHost } from "./CanvasHost";
export type {
  CanvasHostProps,
  CanvasMountComponent,
  DrawBatch,
  DrawingJob,
  DrawInterrupt,
  InterruptReason,
} from "./canvasHostTypes";

// FileCabinet（T-23）：檔案櫃。
export { FileCabinet } from "./FileCabinet";
export type { FileCabinetProps } from "./FileCabinetStore";
export type {
  FileCabinetFs,
  OpenDiagramPort,
  OpenDiagramRequest,
  PollFactory,
  SharePort,
} from "./FileCabinetTypes";
export { CABINET_COPY } from "./FileCabinetTypes";

// Settings（T-24）：設定頁（金鑰面板、偏好面板）。
export { Settings } from "./Settings";
export type { SettingsProps } from "./Settings";
export { SettingsKeyPanel } from "./SettingsKeyPanel";
export type { SettingsKeyPanelProps } from "./SettingsKeyPanel";
export { SettingsPreferences } from "./SettingsPreferences";
export type { SettingsPreferencesProps } from "./SettingsPreferences";
export { DEFAULT_PREFERENCES, SETTINGS_COPY } from "./settingsTypes";
export {
  KEY_STORAGE_NOTES,
  REVEAL_IN_FOLDER_LABEL,
  VOICE_UNAVAILABLE_HINT,
  shouldShowTypingHint,
} from "./platformCopy";
export type {
  Appearance,
  Handedness,
  Preferences,
  PreferencesStore,
  SettingsKeyVault,
} from "./settingsTypes";

// 全域小件（T-24）：斷線橫幅與空狀態引導。
export { ConnectionBanner } from "./ConnectionBanner";
export type { ConnectionBannerProps } from "./ConnectionBanner";
export { EmptyState } from "./EmptyState";
export type { EmptyStateProps } from "./EmptyState";
export { useConnectionStatus } from "./useConnectionStatus";
export type { ConnectionEnv, ConnectionHandlers } from "./useConnectionStatus";
export { BANNER_COPY, EMPTY_STATE_COPY } from "./globalUiTypes";
export type { ConnectionStatus } from "./globalUiTypes";
