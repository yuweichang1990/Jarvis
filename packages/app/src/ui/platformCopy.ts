// 平台能力話術（X-04，規劃 §4.4／§4.5／§4.9）。獨立一檔：ui 元件只吃這裡的文案與
// platform/types 的能力表，不 import 任何平台實作（守門規則 (h) 的邊界）。
//
// 白話：同一顆 app 跑在四種地方，「金鑰收在哪」「有沒有語音」這些話要照實講——
// 不嚇人、不裝懂、也不宣告模式切換（不變式 11）。判斷依據只有 platform 與 caps 兩個輸入。
import type { JarvisPlatform, PlatformCaps } from "../platform/types";
import { SETTINGS_COPY } from "./settingsTypes";

/**
 * 金鑰保存位置的平台別說明（§4.4 表）。
 * web 沿用既有弱儲存警語、一字不改——既有測試與 e2e 的文案斷言不受影響。
 */
export const KEY_STORAGE_NOTES: Record<JarvisPlatform, string> = {
  web: SETTINGS_COPY.insecureStorageWarning,
  ios: "金鑰收在這台裝置的系統鑰匙圈，只有這台裝置解得開，不會跟著 iCloud 同步。",
  android: "金鑰經系統金鑰庫加密後存在這台裝置，只有這台裝置解得開。",
  windows: "金鑰用你的 Windows 帳戶加密後存在這台電腦，換帳戶登入或搬到別台電腦都解不開。",
} as const;

/** 語音在這個平台整組不存在時的誠實說明——說「用打字」，不說「已切換」。 */
export const VOICE_UNAVAILABLE_HINT = "這台裝置沒有語音輸入，直接打字就可以。";

/** 「在檔案總管顯示」按鈕（Windows 桌面殼才有這個能力）。 */
export const REVEAL_IN_FOLDER_LABEL = "在檔案總管顯示";

/**
 * 設定頁要不要顯示「直接打字」說明：只有「平台層面就沒語音」的平台（Windows）顯示。
 * web 的 Web Speech 是執行期偵測（Chrome 有、其他多半沒有），設定頁不越權猜——
 * 對談側的語音鍵本來就會照實出現或消失。
 */
export function shouldShowTypingHint(platform: JarvisPlatform, caps: PlatformCaps): boolean {
  return platform !== "web" && !caps.nativeVoice;
}
