// 錯誤白話翻譯層（docs/decisions/2026-07-12-error-plain-language-layer.md）：
// 使用者看白話、原文進日誌。翻譯是決定性的純函式映射（分類鍵 → 拍板模板），
// 不交給語言模型即席翻譯；未知分類 fail-closed 退 other 的誠實通用句。
//
// TurnErrorKind 鏡射 app 端 ApiErrorKind 的分類值（core 不得 import app，故各自宣告；
// 兩邊的值必須保持一致——app 分類、core 翻譯，靠 EngineStreamEvent.errorKind 傳遞）。

export type TurnErrorKind = "auth" | "network" | "quota" | "rate_limited" | "other";

const TURN_ERROR_COPY: Record<TurnErrorKind, string> = {
  auth: "這句沒送成：金鑰驗證沒過。去設定頁重測一下金鑰，回來接著聊。",
  network: "這句沒送成：網路沒接上。等連線恢復再送一次就好。",
  quota: "這句沒送成：你的帳戶額度用完了。補了額度再回來——卷宗都在，不會丟。",
  rate_limited: "這句沒送成：請求太密集，被暫時限流。歇幾秒再送一次就好。",
  other:
    "這句沒送成，原因我也說不準——原文記在日誌裡了。再試一次看看；一直失敗的話，換個時間再來，卷宗不會丟。",
};

function isTurnErrorKind(kind: string): kind is TurnErrorKind {
  return Object.prototype.hasOwnProperty.call(TURN_ERROR_COPY, kind);
}

/** 分類 → 白話模板。未知或未帶分類一律回 other 通用句（fail-closed，不猜）。 */
export function describeTurnError(kind?: string): string {
  if (kind !== undefined && isTurnErrorKind(kind)) return TURN_ERROR_COPY[kind];
  return TURN_ERROR_COPY.other;
}
