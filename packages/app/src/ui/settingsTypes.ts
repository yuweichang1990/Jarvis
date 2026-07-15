// 設定頁 Settings（T-24）對外型別與文案。獨立一檔，讓 Settings、金鑰面板與偏好面板共用又不互引成環。
//
// 白話：設定頁只有三件事——鑰匙、語音／筆、外觀（設計文件 02 §3.3）。這裡定義它跟外界打交道的形狀：
//   1. 金鑰只轉呼叫 KeyVault，且刻意用「窄口」介面（SettingsKeyVault）把 getKey 擋在型別之外——
//      設定頁碰不到金鑰明文（02-components §3.10、§3.12「Settings 只轉呼叫 KeyVault」）。
//   2. 語音／筆／外觀等偏好走注入的儲存介面（PreferencesStore），與金鑰儲存完全分開，測試給假件。
// 金鑰結果話術一律取自 key-vault 的 KEY_VERDICT_MESSAGES（五種：成功、金鑰不對、沒網路、額度不足、限流），
// 本檔不自行改寫措辭。
import type { KeyVault } from "../key-vault";

/**
 * 設定頁能碰的金鑰保管介面（窄口）：只有非明文的動作。
 * 刻意用 Pick 排除 getKey——設定頁永遠碰不到金鑰明文，這條邊界由型別強制（arch 規則 d 另有靜態掃描把關）。
 */
export type SettingsKeyVault = Pick<
  KeyVault,
  "validateKey" | "setKey" | "clearKey" | "hasKeyLoaded" | "isKeyValidated"
>;

/** 外觀：淺色、深色、或跟隨系統。 */
export type Appearance = "light" | "dark" | "system";

/** 慣用手：左或右（決定「按住說話」大圓鍵與工具擺哪一側）。 */
export type Handedness = "left" | "right";

/**
 * 狀態外化光譜（F1，決策 2026-07-15 status-externalization-spectrum）：
 * 使用者自選「要不要看到 jarvis 對這場設計聊到哪的感覺」。
 * hidden＝什麼都不顯示（預設，現狀）；ambient＝角落一行白話；meter＝頂欄三顆小點。
 * 三檔都永遠不出現數字或分數——進度隱形鐵律禁的是成績單，不是使用者自選的環境訊號。
 */
export type StatusExternalization = "hidden" | "ambient" | "meter";

/**
 * 使用者偏好（不含金鑰）。全部走 PreferencesStore 持久化，與金鑰儲存分開。
 * 註（pen-only 方案 a/b 收斂）：這裡只管「pen-only 開或關」這一個使用者旋鈕；
 * 底層筆手分工要用方案 a（Excalidraw 內建 penMode）還是方案 b（宿主攔截）是 CanvasHost 的實作細節，
 * 待 T-06 真機六判準驗證後由 T-22 收斂，不做成使用者可選項（設計文件 02 §4.4、06-tasks T-05／T-06）。
 */
export interface Preferences {
  /** 語音：按住說話（push-to-talk）。 */
  voicePushToTalk: boolean;
  /** 放開自動送出（預設關——BYOK 下每次誤送都是真金白銀，預設手動確認，設計文件 02 §4.6）。 */
  voiceAutoSend: boolean;
  /** 辨識語言（預設繁體中文 zh-TW）。 */
  recognitionLang: string;
  /** pen-only 模式：只有筆能落墨，手指負責平移與縮放。 */
  penOnly: boolean;
  /** 慣用手。 */
  handedness: Handedness;
  /** 外觀。 */
  appearance: Appearance;
  /** 狀態外化：hidden（不顯示，預設）／ambient（角落白話句）／meter（頂欄三顆小點）。 */
  statusExternalization: StatusExternalization;
}

/**
 * 偏好儲存的注入面（真件走 Capacitor Preferences 或 localStorage；測試給假件）。
 * 與金鑰儲存完全分開——這裡存的是無隱私顧慮的開關值，不碰任何金鑰物料。
 */
export interface PreferencesStore {
  /** 載入已存偏好；沒存過回 null（由呼叫端套 DEFAULT_PREFERENCES）。可只存部分欄位，缺的補預設。 */
  load(): Promise<Partial<Preferences> | null>;
  /** 存回整份偏好（呼叫端一律傳新物件，不就地改動舊值）。 */
  save(prefs: Preferences): Promise<void>;
}

/**
 * 偏好清洗（邊界輸入驗證）：localStorage 是外部資料，可能被手改或殘留舊版形狀。
 * 逐欄白名單驗證——型別對、枚舉值合法才收，非法欄位直接丟棄（由呼叫端補預設），
 * 不拿壞值湊合。決定性純函式：同輸入永遠同輸出。
 */
export function sanitizePreferences(raw: unknown): Partial<Preferences> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Partial<Preferences> = {};
  if (typeof src.voicePushToTalk === "boolean") out.voicePushToTalk = src.voicePushToTalk;
  if (typeof src.voiceAutoSend === "boolean") out.voiceAutoSend = src.voiceAutoSend;
  if (
    typeof src.recognitionLang === "string" &&
    src.recognitionLang.length > 0 &&
    src.recognitionLang.length <= 35 // BCP-47 語言標籤的實務長度上限
  ) {
    out.recognitionLang = src.recognitionLang;
  }
  if (typeof src.penOnly === "boolean") out.penOnly = src.penOnly;
  if (src.handedness === "left" || src.handedness === "right") out.handedness = src.handedness;
  if (src.appearance === "light" || src.appearance === "dark" || src.appearance === "system") {
    out.appearance = src.appearance;
  }
  if (
    src.statusExternalization === "hidden" ||
    src.statusExternalization === "ambient" ||
    src.statusExternalization === "meter"
  ) {
    out.statusExternalization = src.statusExternalization;
  }
  return out;
}

/** 偏好預設值（對照設計文件 02 §3.3 的畫面初值）。 */
export const DEFAULT_PREFERENCES: Preferences = {
  voicePushToTalk: true,
  voiceAutoSend: false,
  recognitionLang: "zh-TW",
  penOnly: true,
  handedness: "right",
  appearance: "system",
  // 預設不顯示（不改變既有使用者的體驗）；要不要換預設，等擁有者實測後再議（見決策紀錄）。
  statusExternalization: "hidden",
};

/** 設定頁的固定文案（zh-TW 白話、不宣告模式切換；金鑰結果話術另取自 KEY_VERDICT_MESSAGES）。 */
export const SETTINGS_COPY = {
  title: "設定",
  back: "返回",
  // ── 金鑰區 ──
  keySectionTitle: "你的 Anthropic 金鑰",
  keyIntro: "jarvis 用它替你直連 AI，費用算在你的帳上。",
  keyInputLabel: "Anthropic 金鑰",
  keyPlaceholder: "貼上你的金鑰",
  test: "測試連線",
  testing: "測試中…",
  reveal: "顯示金鑰",
  hide: "隱藏金鑰",
  // 命名避開 getKey 字樣（arch 規則 d 靜態掃描），改用 noKeyHelp。
  noKeyHelp: "還沒有金鑰？到 console.anthropic.com 申請（附教學）。",
  storedHint: "金鑰已收好在這台裝置，可以隨時重新測試或清除。",
  // 組裝層必接（桌機須把 Settings 的 insecureKeyStorage 傳 true 以顯示這句弱儲存提醒）——T-25 接線清單項。
  insecureStorageWarning: "這是瀏覽器：金鑰存在本機瀏覽器儲存，安全性不如 iPad 的鑰匙圈。",
  clear: "清除金鑰",
  clearConfirmPrompt: "確定要清除這台裝置上的金鑰嗎？清除後要重新貼上才能再用 AI。",
  clearConfirm: "確定清除",
  clearCancel: "取消",
  // ── 語音／筆／外觀區 ──
  prefsSectionTitle: "語音、筆與外觀",
  voicePushToTalk: "語音：按住說話",
  voiceAutoSend: "放開自動送出",
  recognitionLang: "辨識語言",
  langZhTw: "繁體中文 zh-TW",
  penOnly: "筆：pen-only 模式",
  penOnlyHint: "只有筆能畫，手指負責移動與縮放。",
  handedness: "慣用手",
  handLeft: "左",
  handRight: "右",
  appearance: "外觀",
  appearanceLight: "淺色",
  appearanceDark: "深色",
  appearanceSystem: "跟隨系統",
  statusExternalization: "設計進展的顯示",
  statusExternalizationHint: "顯示 jarvis 感覺這場聊到哪；只有白話，不會有數字或分數。",
  statusHidden: "不顯示（預設）",
  statusAmbient: "角落一行白話",
  statusMeter: "頂欄三顆小點",
  on: "開",
  off: "關",
} as const;
