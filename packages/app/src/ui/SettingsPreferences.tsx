// 設定頁偏好面板 SettingsPreferences（T-24）：語音、pen-only、慣用手、外觀。
//
// 白話：這塊管四組沒有隱私顧慮的開關，全部走注入的 PreferencesStore 存回，跟金鑰儲存完全分開。
// 每次改動都回傳「一份新的偏好物件」交給 store.save（不就地改動舊值——不可變資料，方便除錯與追溯）。
//
// pen-only 方案 a/b 收斂備註：這裡只有「pen-only 開或關」一個旋鈕；筆手分工底層要用 Excalidraw
// 內建 penMode（方案 a）還是宿主攔截（方案 b），是 CanvasHost 的實作細節，待 T-06 真機驗證後由 T-22
// 收斂，不做成使用者可選項（設計文件 02 §4.4）。
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { TOKENS } from "./theme";
import {
  DEFAULT_PREFERENCES,
  SETTINGS_COPY,
  type Appearance,
  type Handedness,
  type Preferences,
  type PreferencesStore,
  type StatusExternalization,
} from "./settingsTypes";

export interface SettingsPreferencesProps {
  /** 偏好儲存注入面（真件走 Capacitor Preferences／localStorage；測試給假件）。 */
  store: PreferencesStore;
  /**
   * 偏好一改就通知（帶整份新偏好物件）：讓殼即時套用外觀與慣用手，不等關頁。
   * 通知的是畫面上的樂觀新值——與既有「存回失敗不影響畫面」的行為一致。
   */
  onPrefsChange?: (prefs: Preferences) => void;
}

export function SettingsPreferences({ store, onPrefsChange }: SettingsPreferencesProps): JSX.Element {
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const storeRef = useRef(store);
  storeRef.current = store;

  // 使用者是否已手動切過任何開關。用來擋「初始讀檔比手動切換晚到」的競態：
  // 讀檔結果晚到時若已有手動切換，不得拿舊值蓋回使用者剛切的新值。
  const userEditedRef = useRef(false);
  // 存檔序列化：遞增序號＋串鏈，等前一筆 save 完成才發下一筆；且只有仍是最新序號的那筆才真的寫回，
  // 慢筆完成時若已被更新的一筆取代就跳過——避免慢 save 蓋掉新值（M2）。
  const saveSeqRef = useRef(0);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    void storeRef.current.load().then((saved) => {
      // 缺的欄位補預設（store 可能只存了部分欄位）；使用者已先手切換則不覆蓋。
      if (alive && saved && !userEditedRef.current) setPrefs((prev) => ({ ...prev, ...saved }));
    });
    return () => void (alive = false);
  }, []);

  function persist(next: Preferences): void {
    const seq = ++saveSeqRef.current;
    saveChainRef.current = saveChainRef.current
      .catch(() => undefined) // 前一筆失敗不阻斷後續（偏好非關鍵，不 fail-closed 擋人）
      .then(() => (seq === saveSeqRef.current ? storeRef.current.save(next) : undefined));
  }

  // 回傳新物件、不就地改動；存回失敗不影響畫面已切換的樂觀狀態。
  function update(patch: Partial<Preferences>): void {
    userEditedRef.current = true;
    const next: Preferences = { ...prefs, ...patch };
    setPrefs(next);
    persist(next);
    onPrefsChange?.(next); // 即時通知殼（外觀、慣用手當場生效，不等關頁）
  }

  return (
    <section style={styles.section} aria-labelledby="settings-prefs-title">
      <h2 id="settings-prefs-title" style={styles.title}>
        {SETTINGS_COPY.prefsSectionTitle}
      </h2>

      <Switch
        label={SETTINGS_COPY.voicePushToTalk}
        checked={prefs.voicePushToTalk}
        onChange={(v) => update({ voicePushToTalk: v })}
      />
      <Switch
        label={SETTINGS_COPY.voiceAutoSend}
        checked={prefs.voiceAutoSend}
        onChange={(v) => update({ voiceAutoSend: v })}
      />

      <label style={styles.selectRow}>
        <span style={styles.selectLabel}>{SETTINGS_COPY.recognitionLang}</span>
        <select
          aria-label={SETTINGS_COPY.recognitionLang}
          style={styles.select}
          value={prefs.recognitionLang}
          onChange={(event) => update({ recognitionLang: event.target.value })}
        >
          <option value="zh-TW">{SETTINGS_COPY.langZhTw}</option>
        </select>
      </label>

      <Switch
        label={SETTINGS_COPY.penOnly}
        hint={SETTINGS_COPY.penOnlyHint}
        checked={prefs.penOnly}
        onChange={(v) => update({ penOnly: v })}
      />

      <label style={styles.selectRow}>
        <span style={styles.selectLabel}>{SETTINGS_COPY.handedness}</span>
        <select
          aria-label={SETTINGS_COPY.handedness}
          style={styles.select}
          value={prefs.handedness}
          onChange={(event) => update({ handedness: event.target.value as Handedness })}
        >
          <option value="left">{SETTINGS_COPY.handLeft}</option>
          <option value="right">{SETTINGS_COPY.handRight}</option>
        </select>
      </label>

      <label style={styles.selectRow}>
        <span style={styles.selectLabel}>{SETTINGS_COPY.appearance}</span>
        <select
          aria-label={SETTINGS_COPY.appearance}
          style={styles.select}
          value={prefs.appearance}
          onChange={(event) => update({ appearance: event.target.value as Appearance })}
        >
          <option value="light">{SETTINGS_COPY.appearanceLight}</option>
          <option value="dark">{SETTINGS_COPY.appearanceDark}</option>
          <option value="system">{SETTINGS_COPY.appearanceSystem}</option>
        </select>
      </label>

      {/* 狀態外化光譜（F1）：三檔自選，預設不顯示；三檔都永無數字（進度隱形鐵律相容）。 */}
      <label style={styles.selectRow}>
        <span style={styles.switchTextCol}>
          <span style={styles.selectLabel}>{SETTINGS_COPY.statusExternalization}</span>
          <span style={styles.switchHint}>{SETTINGS_COPY.statusExternalizationHint}</span>
        </span>
        <select
          aria-label={SETTINGS_COPY.statusExternalization}
          style={styles.select}
          value={prefs.statusExternalization}
          onChange={(event) =>
            update({ statusExternalization: event.target.value as StatusExternalization })
          }
        >
          <option value="hidden">{SETTINGS_COPY.statusHidden}</option>
          <option value="ambient">{SETTINGS_COPY.statusAmbient}</option>
          <option value="meter">{SETTINGS_COPY.statusMeter}</option>
        </select>
      </label>
    </section>
  );
}

interface SwitchProps {
  label: string;
  checked: boolean;
  hint?: string;
  onChange: (value: boolean) => void;
}

function Switch({ label, checked, hint, onChange }: SwitchProps): JSX.Element {
  return (
    <div style={styles.switchWrap}>
      <div style={styles.switchTextCol}>
        <span style={styles.switchLabel}>{label}</span>
        {hint && <span style={styles.switchHint}>{hint}</span>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        style={{ ...styles.switch, ...(checked ? styles.switchOn : styles.switchOff) }}
        onClick={() => onChange(!checked)}
      >
        {checked ? SETTINGS_COPY.on : SETTINGS_COPY.off}
      </button>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  section: { display: "flex", flexDirection: "column", gap: 12, fontFamily: "system-ui, sans-serif" },
  title: { margin: 0, fontSize: 17, fontWeight: 600 },
  switchWrap: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 },
  switchTextCol: { display: "flex", flexDirection: "column", gap: 2 },
  switchLabel: { fontSize: 15 },
  switchHint: { fontSize: 12, color: TOKENS.textSecondary },
  switch: {
    minWidth: 52,
    padding: "4px 12px",
    borderRadius: 999,
    border: "none",
    fontSize: 13,
    cursor: "pointer",
  },
  switchOn: { background: TOKENS.accent, color: TOKENS.onAccent },
  switchOff: { background: TOKENS.surfaceStrong, color: TOKENS.textSecondary },
  selectRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 },
  selectLabel: { fontSize: 15 },
  select: {
    padding: "6px 10px",
    borderRadius: 8,
    border: `1px solid ${TOKENS.borderStrong}`,
    background: TOKENS.surface,
    color: TOKENS.text,
    fontSize: 14,
  },
};
