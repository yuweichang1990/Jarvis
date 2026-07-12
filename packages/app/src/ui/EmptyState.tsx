// 空狀態引導 EmptyState（T-24，e2e 翻譯表第 9 條）。
//
// 白話：還沒有卷宗、還沒有場景時，這個小件用一句白話請使用者回對話聊清楚。關鍵紀律是「零請求」——
// 它是純呈現，沒有任何網路依賴，渲染全程不發任何 API 請求（沒有卷宗時去打 API 熱身是舊檢視器要避免的坑）。
import type { CSSProperties } from "react";
import { renderSafeText } from "./renderSafeText";
import { TOKENS } from "./theme";

export interface EmptyStateProps {
  /** 白話提示（例：EMPTY_STATE_COPY.noDossier）。一律當純文字渲染，不 innerHTML。 */
  message: string;
  /** 可選的行動鍵文字（例：「回到對話」）。 */
  actionLabel?: string;
  /** 行動鍵的轉呼叫（例：切回對話畫面）；有 actionLabel 也有 onAction 才顯示按鈕。 */
  onAction?: () => void;
}

export function EmptyState({ message, actionLabel, onAction }: EmptyStateProps): JSX.Element {
  const showAction = actionLabel !== undefined && onAction !== undefined;
  return (
    <div role="note" data-testid="empty-state" style={styles.wrap}>
      <p style={styles.message}>{renderSafeText(message)}</p>
      {showAction && (
        <button type="button" style={styles.action} onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  wrap: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 32,
    textAlign: "center",
    color: TOKENS.textSecondary,
    fontFamily: "system-ui, sans-serif",
  },
  message: { margin: 0, fontSize: 15, lineHeight: 1.6, maxWidth: 420 },
  action: {
    padding: "8px 16px",
    borderRadius: 999,
    border: `1px solid ${TOKENS.accentText}`,
    background: "transparent",
    color: TOKENS.accentText,
    fontSize: 14,
    cursor: "pointer",
  },
};
