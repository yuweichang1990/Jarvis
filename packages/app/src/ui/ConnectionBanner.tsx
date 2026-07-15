// 斷線橫幅 ConnectionBanner（T-24，e2e 翻譯表第 8 條）。
//
// 白話：這是罩在整個 app 上的一條橫幅。沒網路時常駐（第一級），提醒「聊天要等連上，但畫布與卷宗照用」；
// 網路回來時短暫報一聲「可以繼續了」（第二級），隨後自動收起。它只是把狀態畫出來——判斷現在是哪一級、
// 什麼時候自動收，是 useConnectionStatus 的事（狀態與呈現分離，才好測）。
import type { CSSProperties } from "react";
import { BANNER_COPY, type ConnectionStatus } from "./globalUiTypes";
import { TOKENS } from "./theme";

export interface ConnectionBannerProps {
  status: ConnectionStatus;
}

export function ConnectionBanner({ status }: ConnectionBannerProps): JSX.Element | null {
  if (status === "online") return null; // 正常時不佔畫面
  const offline = status === "offline";
  return (
    <div
      data-testid="connection-banner"
      data-status={status}
      // offline 是需要留意的持續狀態（assertive）；recovering 是短暫報喜（polite）。
      role={offline ? "alert" : "status"}
      aria-live={offline ? "assertive" : "polite"}
      style={offline ? styles.offline : styles.recovering}
    >
      {offline ? BANNER_COPY.offline : BANNER_COPY.recovering}
    </div>
  );
}

const base: CSSProperties = {
  padding: "8px 16px",
  fontSize: 14,
  lineHeight: 1.5,
  textAlign: "center",
  fontFamily: "system-ui, sans-serif",
};

const styles: Record<string, CSSProperties> = {
  offline: { ...base, background: TOKENS.bannerWarnSurface, color: TOKENS.bannerWarnText },
  recovering: { ...base, background: TOKENS.bannerOkSurface, color: TOKENS.bannerOkText },
};
