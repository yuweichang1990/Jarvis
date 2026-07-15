// 設定頁金鑰面板 SettingsKeyPanel（T-24，元件關係表第 18 列、05-flows §3.d）。
//
// 白話：這塊管「貼金鑰、按測試連線、看結果、一鍵清除」。它一根手指都碰不到金鑰明文——
// 輸入框的值直接交給 KeyVault 的 validateKey／setKey，設定頁自己不存、不記、不外流（02-components §3.10）。
// 結果話術一律取自 KEY_VERDICT_MESSAGES（成功、金鑰不對、沒網路、額度不足、限流五種），本檔不改措辭。
//
// 三條紀律：
//   1. 先驗後存（fail-closed）：驗證通過才 setKey；沒網路是唯一例外——先幫你收好但不標已驗證。
//   2. 任何失敗都不清空輸入框（不刁難）；只有成功後清空，避免明文續留在 React state tree。
//   3. 清除要走「確認一步」，不手滑一下就清掉。
import { useEffect, useState, type CSSProperties } from "react";
import { KEY_VERDICT_MESSAGES } from "../key-vault";
import type { ValidateResult } from "../key-vault";
import type { JarvisPlatform } from "../platform/types";
import { KEY_STORAGE_NOTES } from "./platformCopy";
import { SETTINGS_COPY, type SettingsKeyVault } from "./settingsTypes";
import { TOKENS } from "./theme";

export interface SettingsKeyPanelProps {
  /** 金鑰保管的窄口（型別上就沒有 getKey，設定頁碰不到明文）。 */
  vault: SettingsKeyVault;
  /** 舊二分旗標（相容保留）：未傳 platform 時，true 顯示瀏覽器弱儲存警語。 */
  insecureKeyStorage?: boolean;
  /** 平台別話術（X-04）：傳了就照 KEY_STORAGE_NOTES 講「金鑰收在哪」，優先於舊旗標。 */
  platform?: JarvisPlatform;
  /**
   * 只在「驗證通過（verdict ok）且金鑰真的存好」時通知一次（缺金鑰引路的自動續送靠它；
   * 決策 2026-07-12 key-onboarding-auto-resume）。離線暫存（network）與各種失敗都不算。
   */
  onKeyValidated?: () => void;
}

export function SettingsKeyPanel({
  vault,
  insecureKeyStorage,
  platform,
  onKeyValidated,
}: SettingsKeyPanelProps): JSX.Element {
  const [draft, setDraft] = useState(""); // 輸入框當下值（唯一持有處，交給 vault 後不另存）
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ValidateResult | null>(null);
  const [stored, setStored] = useState(false);
  const [validated, setValidated] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);

  async function refreshStored(): Promise<void> {
    setStored(await vault.hasKeyLoaded());
    setValidated(vault.isKeyValidated());
  }

  useEffect(() => {
    void refreshStored();
    // 掛載時同步一次「這台裝置是否已有金鑰」，之後由各動作觸發更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onTest(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const verdict = await vault.validateKey(draft);
      // 通過→存；沒網路→離線暫存（vault 內部不標已驗證，恢復連線後仍要重驗）。
      let storedOk = false;
      if (verdict.verdict === "ok" || verdict.verdict === "network") {
        try {
          await vault.setKey(draft);
          storedOk = true;
        } catch {
          // vault 拒收就當沒存，話術照 verdict 顯示、不假裝存好了。
        }
      }
      await refreshStored();
      setResult(verdict);
      if (verdict.verdict === "ok") setDraft(""); // 成功後不讓明文續留 state tree
      // 驗證通過且真的存好，才對外通知恰好一次（離線暫存不算——那把鑰匙還沒驗過）。
      if (verdict.verdict === "ok" && storedOk) onKeyValidated?.();
    } catch {
      // 非預期例外：退到誠實的一般化話術，不猜原因、不宣告模式。
      setResult({ valid: false, message: KEY_VERDICT_MESSAGES.other, verdict: "other" });
    } finally {
      setBusy(false);
    }
  }

  async function onClearConfirm(): Promise<void> {
    await vault.clearKey();
    await refreshStored();
    setDraft("");
    setResult(null);
    setConfirmingClear(false);
  }

  return (
    <section style={styles.section} aria-labelledby="settings-key-title">
      <h2 id="settings-key-title" style={styles.title}>
        {SETTINGS_COPY.keySectionTitle}
      </h2>
      <p style={styles.intro}>{SETTINGS_COPY.keyIntro}</p>
      {(() => {
        // 平台別話術優先；沒傳 platform 就維持舊二分行為（相容）。web 的說明是警語口吻，
        // 其他平台是「收在系統保險箱」的安心說明，用不同顏色但同一個位置。
        const note =
          platform !== undefined
            ? KEY_STORAGE_NOTES[platform]
            : insecureKeyStorage
              ? SETTINGS_COPY.insecureStorageWarning
              : null;
        if (note === null) return null;
        const warningTone = platform === undefined || platform === "web";
        return <p style={warningTone ? styles.warning : styles.storageNote}>{note}</p>;
      })()}

      <div style={styles.inputRow}>
        <input
          aria-label={SETTINGS_COPY.keyInputLabel}
          type={reveal ? "text" : "password"}
          style={styles.input}
          value={draft}
          placeholder={SETTINGS_COPY.keyPlaceholder}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          type="button"
          aria-label={reveal ? SETTINGS_COPY.hide : SETTINGS_COPY.reveal}
          style={styles.iconButton}
          onClick={() => setReveal((v) => !v)}
        >
          {reveal ? "🙈" : "👁"}
        </button>
        <button type="button" style={styles.testButton} disabled={busy} onClick={() => void onTest()}>
          {busy ? SETTINGS_COPY.testing : SETTINGS_COPY.test}
        </button>
      </div>

      {result && (
        <div role="status" aria-live="polite" style={result.valid ? styles.ok : styles.bad}>
          {result.message}
        </div>
      )}

      {stored && validated && !confirmingClear && (
        <p style={styles.storedHint}>{SETTINGS_COPY.storedHint}</p>
      )}

      <p style={styles.help}>{SETTINGS_COPY.noKeyHelp}</p>

      {stored &&
        (confirmingClear ? (
          <div style={styles.confirmRow} role="group" aria-label={SETTINGS_COPY.clear}>
            <span style={styles.confirmPrompt}>{SETTINGS_COPY.clearConfirmPrompt}</span>
            <button type="button" style={styles.dangerButton} onClick={() => void onClearConfirm()}>
              {SETTINGS_COPY.clearConfirm}
            </button>
            <button type="button" style={styles.plainButton} onClick={() => setConfirmingClear(false)}>
              {SETTINGS_COPY.clearCancel}
            </button>
          </div>
        ) : (
          <button type="button" style={styles.clearButton} onClick={() => setConfirmingClear(true)}>
            {SETTINGS_COPY.clear}
          </button>
        ))}
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  section: { display: "flex", flexDirection: "column", gap: 8, fontFamily: "system-ui, sans-serif" },
  title: { margin: 0, fontSize: 17, fontWeight: 600 },
  intro: { margin: 0, fontSize: 13, color: TOKENS.textSecondary, lineHeight: 1.5 },
  warning: { margin: 0, fontSize: 13, color: TOKENS.warningText, lineHeight: 1.5 },
  storageNote: { margin: 0, fontSize: 13, color: TOKENS.textSecondary, lineHeight: 1.5 },
  inputRow: { display: "flex", alignItems: "center", gap: 8 },
  input: {
    flex: 1,
    padding: "9px 12px",
    borderRadius: 10,
    border: `1px solid ${TOKENS.borderStrong}`,
    background: TOKENS.surface,
    color: TOKENS.text,
    fontSize: 14,
    fontFamily: "monospace",
  },
  iconButton: { border: "none", background: "transparent", fontSize: 18, cursor: "pointer" },
  testButton: {
    padding: "9px 14px",
    borderRadius: 10,
    border: "none",
    background: TOKENS.accent,
    color: TOKENS.onAccent,
    fontSize: 14,
    cursor: "pointer",
  },
  ok: { fontSize: 14, color: TOKENS.successText, lineHeight: 1.5 },
  bad: { fontSize: 14, color: TOKENS.dangerText, lineHeight: 1.5 },
  storedHint: { margin: 0, fontSize: 13, color: TOKENS.textSecondary },
  help: { margin: 0, fontSize: 13, color: TOKENS.accentText },
  confirmRow: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  confirmPrompt: { fontSize: 13, color: TOKENS.dangerText, flex: "1 1 100%" },
  clearButton: {
    alignSelf: "flex-start",
    padding: "6px 12px",
    borderRadius: 8,
    border: `1px solid ${TOKENS.borderStrong}`,
    background: "transparent",
    color: TOKENS.dangerText,
    fontSize: 13,
    cursor: "pointer",
  },
  dangerButton: {
    padding: "6px 12px",
    borderRadius: 8,
    border: "none",
    background: TOKENS.danger,
    color: TOKENS.onDanger,
    fontSize: 13,
    cursor: "pointer",
  },
  plainButton: {
    padding: "6px 12px",
    borderRadius: 8,
    border: `1px solid ${TOKENS.borderStrong}`,
    background: "transparent",
    color: TOKENS.text,
    fontSize: 13,
    cursor: "pointer",
  },
};
