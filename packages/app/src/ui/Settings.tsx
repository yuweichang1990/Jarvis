// 設定頁 Settings（T-24，02-components §3.12、設計文件 02 §3.3）。
//
// 白話：設定頁把三件事擺在一頁——鑰匙（金鑰面板）、語音／筆／外觀（偏好面板）。它只是把兩塊面板
// 擺好、接上注入的 KeyVault 與偏好儲存；一根手指都碰不到金鑰明文（金鑰全交給 SettingsKeyPanel 轉呼叫 vault）。
import type { CSSProperties } from "react";
import type { JarvisPlatform, PlatformCaps } from "../platform/types";
import { shouldShowTypingHint, VOICE_UNAVAILABLE_HINT } from "./platformCopy";
import { SettingsKeyPanel } from "./SettingsKeyPanel";
import { SettingsPreferences } from "./SettingsPreferences";
import { TOKENS } from "./theme";
import {
  SETTINGS_COPY,
  type Preferences,
  type PreferencesStore,
  type SettingsKeyVault,
} from "./settingsTypes";

export interface SettingsProps {
  /** 金鑰保管的窄口（沒有 getKey，碰不到明文）。 */
  vault: SettingsKeyVault;
  /** 偏好儲存注入面（與金鑰儲存分開）。 */
  store: PreferencesStore;
  /** 舊二分旗標（相容保留）：未傳 platform 時，true 顯示瀏覽器弱儲存警語。 */
  insecureKeyStorage?: boolean;
  /** 所在平台（X-04）：金鑰保存位置與語音說明的話術依據。 */
  platform?: JarvisPlatform;
  /** 平台能力表（X-04）：與 platform 一起傳；UI 話術的單一依據（§4.9）。 */
  caps?: PlatformCaps;
  /** 「返回」鍵（可選；app 組裝層接畫面切換）。 */
  onBack?: () => void;
  /** 驗鑰通過且存好時通知（轉交金鑰面板；缺金鑰引路的自動續送靠它）。 */
  onKeyValidated?: () => void;
  /**
   * 偏好一改就通知（轉交偏好面板）：殼據此即時套用外觀與慣用手，
   * 不必等關掉設定頁（決策 2026-07-12 revoke-theme-exemption）。
   */
  onPrefsChange?: (prefs: Preferences) => void;
}

export function Settings({
  vault,
  store,
  insecureKeyStorage,
  platform,
  caps,
  onBack,
  onKeyValidated,
  onPrefsChange,
}: SettingsProps): JSX.Element {
  const typingHint =
    platform !== undefined && caps !== undefined && shouldShowTypingHint(platform, caps);
  return (
    <div style={styles.page}>
      <header style={styles.header}>
        {onBack && (
          <button type="button" aria-label={SETTINGS_COPY.back} style={styles.back} onClick={onBack}>
            ←
          </button>
        )}
        <h1 style={styles.title}>{SETTINGS_COPY.title}</h1>
      </header>

      <div style={styles.body}>
        <SettingsKeyPanel
          vault={vault}
          insecureKeyStorage={insecureKeyStorage}
          platform={platform}
          onKeyValidated={onKeyValidated}
        />
        <hr style={styles.divider} />
        {typingHint && <p style={styles.typingHint}>{VOICE_UNAVAILABLE_HINT}</p>}
        <SettingsPreferences store={store} onPrefsChange={onPrefsChange} />
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  page: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    fontFamily: "system-ui, sans-serif",
    color: TOKENS.text,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "12px 16px",
    borderBottom: `1px solid ${TOKENS.border}`,
  },
  back: { border: "none", background: "transparent", color: TOKENS.text, fontSize: 20, cursor: "pointer" },
  title: { margin: 0, fontSize: 20, fontWeight: 600 },
  body: { flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 20, padding: 16 },
  typingHint: { margin: 0, fontSize: 13, color: TOKENS.textSecondary, lineHeight: 1.5 },
  divider: { width: "100%", border: "none", borderTop: `1px solid ${TOKENS.border}`, margin: 0 },
};
