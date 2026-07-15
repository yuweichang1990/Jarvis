// UI components (T-03 起腳手架)。ChatPanel（T-21）與 CanvasHost（T-22）已落地；
// FileCabinet（T-23）與 Settings（T-24）並行中，落地後於下方補匯出。
export const UI_SCAFFOLD = true;

// ChatPanel（T-21）：對話面板。
export { ChatPanel } from "./ChatPanel";
export { CHAT_COPY } from "./chatPanelTypes";
export type {
  ChatMessageAction,
  ChatMessageView,
  ChatPanelHandle,
  ChatPanelProps,
  ChatTurnEvent,
  ChatTurnRequest,
  ChatTurnRunner,
  TurnStep,
} from "./chatPanelTypes";

// 進度膠囊（決策 2026-07-12 streaming-optimistic-display）：五步進度的拍板句。
export { stepLabel } from "./stepCapsule";

// F3 熟手快車道（決策 2026-07-15 expert-fast-lane）：命令面板浮層與決定性指令映射。
export { CommandPalette } from "./CommandPalette";
export type { CommandPaletteProps } from "./CommandPalette";
export {
  PALETTE_COMMANDS,
  PALETTE_COPY,
  resolvePaletteAction,
} from "./commandPaletteActions";
export type { PaletteAction, PaletteCommandDef, PaletteCommandId } from "./commandPaletteActions";

// CostLamp（費用修復包，決策 2026-07-12 cost-chip-parameters）：頂欄費用小燈。
export { CostLamp, costLampAriaLabel } from "./CostLamp";
export type { CostLampProps } from "./CostLamp";

// 狀態外化光譜（F1，決策 2026-07-15 status-externalization-spectrum）：
// 角落白話環境句、頂欄微儀表與熄燈判定。
export { AmbientStatusLine, MaturityMeter, statusQuiet } from "./StatusExternalization";
export type { AmbientStatusLineProps, MaturityMeterProps } from "./StatusExternalization";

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
export { DEFAULT_PREFERENCES, SETTINGS_COPY, sanitizePreferences } from "./settingsTypes";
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
  StatusExternalization,
} from "./settingsTypes";

// 佈景主題（決策 2026-07-12 revoke-theme-exemption）：三層 token 的元件層常數與
// 外觀對應主題的決定性核心。實際色碼住 tokens.css（main.tsx 載入）。
export {
  prefersDarkScheme,
  prefersReducedMotion,
  resolveTheme,
  watchSystemDark,
  TOKENS,
} from "./theme";
export type { UiTheme } from "./theme";

// 全域小件（T-24）：斷線橫幅與空狀態引導。
export { ConnectionBanner } from "./ConnectionBanner";
export type { ConnectionBannerProps } from "./ConnectionBanner";
export { EmptyState } from "./EmptyState";
export type { EmptyStateProps } from "./EmptyState";
export { useConnectionStatus } from "./useConnectionStatus";
export type { ConnectionEnv, ConnectionHandlers } from "./useConnectionStatus";
export { BANNER_COPY, EMPTY_STATE_COPY } from "./globalUiTypes";
export type { ConnectionStatus } from "./globalUiTypes";
