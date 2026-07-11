// 四種驗鑰結果的白話話術，逐字對照 docs/devplan-app-v1/05-flows.md §3.d（正典）。
// T-24 設定頁直接取用這份常數，不自行改寫措辭。other 不在正典四分支內，
// 給誠實的一般化說法（不假裝知道原因、不宣告模式）。
import type { ProbeOutcome } from "./types";

export const KEY_VERDICT_MESSAGES: Record<ProbeOutcome, string> = {
  ok: "連線正常。金鑰只存在這台裝置的鑰匙圈，不會上傳。",
  auth: "這把鑰匙開不了門，檢查有沒有少貼一段。",
  network: "現在連不上網，金鑰先幫你收好，等等再測。",
  quota: "鑰匙是對的，但帳戶額度不夠了。",
  // T-20 安全複審追補（2026-07-10）：速率限流與帳務額度分開，避免誤導使用者去充值
  rate_limited: "打得太快，被暫時限流了——等幾秒再試一次就好。",
  empty: "請先貼上金鑰。",
  other: "測試連線沒成功，稍後再試一次。",
};

/** 金鑰樣式遮罩：全域錯誤與 log 路徑一律先過這層（03-interfaces §4.3 遮罩規則）。 */
const KEY_SHAPE_PATTERN = /sk-ant-[A-Za-z0-9_-]{2,}/g;
export const REDACTED_KEY = "[redacted-key]";

export function maskKeyShapes(text: string): string {
  return text.replace(KEY_SHAPE_PATTERN, REDACTED_KEY);
}
