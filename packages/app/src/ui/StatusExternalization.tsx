// F1 狀態外化光譜——呈現層元件（決策 2026-07-15 status-externalization-spectrum）。
//
// 白話：使用者在設定頁選了 ambient 或 meter 檔之後，這裡負責把「jarvis 感覺這場聊到哪」
// 安靜地放在畫面邊上——
//   AmbientStatusLine＝畫面角落一行小字（餘光位置），狀態變了才輕輕換句（透明度過渡），
//     不可點擊、不能展開成任何成績單；
//   MaturityMeter＝頂欄三顆小點（一軸一顆），實心程度照三檔（空心／半實／實心），
//     hover 顯示該軸的白話句；質詰進行中整組熄燈讓路（安靜駕駛艙規則），輪後恢復。
// 兩者都只讀最新的三軸成熟度與階段，永遠不顯示數字；句子與三檔判定全部來自
// core 的決定性純函式（jarvis-core/src/ambientStatus），這裡只照著畫。
import { useEffect, useState, type CSSProperties } from "react";
import {
  AXIS_LABELS,
  AXIS_STATUS_PHRASES,
  axisTier,
  ambientStatus,
  type AxisKey,
  type AxisMaturity,
  type AxisTier,
  type Phase,
} from "jarvis-core/src/ambientStatus";
import { TOKENS } from "./theme";

/**
 * 熄燈判定（決定性純函式；13-3 關鍵階段熄燈）：有「還沒回應的質詰」就熄燈。
 * 高張力（tension high）經閘門放行後就是一條未回應質詰，所以這一條判定同時涵蓋
 * 「本輪有 open challenge」與「tension high 放行」兩種說法；被閘門壓下的張力
 * 屬引擎內部，不外洩到呈現層（本卡鐵律：不碰引擎內部）。
 */
export function statusQuiet(challenges: readonly { answered: boolean }[] | undefined): boolean {
  return (challenges ?? []).some((challenge) => !challenge.answered);
}

// ── 環境句（ambient 檔） ────────────────────────────────────────────────────

/** 換句時的淡出毫秒數：先淡出、換句、再淡入，不跳動。 */
const AMBIENT_FADE_MS = 200;

export interface AmbientStatusLineProps {
  /** 最新的三軸成熟度（來源：每輪感知訊號落定後的 session 狀態）。 */
  axisMaturity: AxisMaturity;
  /** 最新階段（簽名保留給日後分階段換語氣；現階段不影響句子）。 */
  phase: Phase;
}

/** 畫面角落的一行白話環境句：餘光位置、不可點擊、狀態變了才輕輕換句。 */
export function AmbientStatusLine({ axisMaturity, phase }: AmbientStatusLineProps): JSX.Element {
  const target = ambientStatus(axisMaturity, phase);
  const [shown, setShown] = useState(target);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (target === shown) return;
    setFading(true); // 先淡出（句子維持舊的，不跳字）
    const timer = setTimeout(() => {
      setShown(target);
      setFading(false);
    }, AMBIENT_FADE_MS);
    return () => clearTimeout(timer);
  }, [target, shown]);

  return (
    // 刻意不用 role="status"（live region）：環境訊號的本分是安靜待著，不對讀屏器出聲。
    <span
      data-testid="ambient-status"
      style={{ ...styles.ambientLine, opacity: fading ? 0 : 1 }}
    >
      {shown}
    </span>
  );
}

// ── 微儀表（meter 檔） ─────────────────────────────────────────────────────

/** 三檔對實心程度（決定性映射）：起步＝空心、成形中＝半實、大致清楚＝實心。 */
const TIER_FILL: Record<AxisTier, "hollow" | "half" | "full"> = {
  low: "hollow",
  mid: "half",
  high: "full",
};

/** 小點的視覺（照實心程度選底色；色值全走語意 token，深色主題自動換階）。 */
function dotStyle(fill: "hollow" | "half" | "full"): CSSProperties {
  const backgrounds: Record<typeof fill, string> = {
    hollow: "transparent",
    half: `linear-gradient(to top, ${TOKENS.accent} 50%, transparent 50%)`,
    full: TOKENS.accent,
  };
  return { ...styles.dot, background: backgrounds[fill] };
}

const AXIS_ORDER: readonly AxisKey[] = ["problemAndAudience", "userFlow", "businessValue"];

export interface MaturityMeterProps {
  /** 最新的三軸成熟度。 */
  axisMaturity: AxisMaturity;
  /** 熄燈（質詰進行中讓路）；判定用 statusQuiet 純函式，這裡只照著淡出。 */
  quiet: boolean;
}

/** 頂欄三顆小點：一軸一顆，hover 顯示白話句；quiet 時整組淡出並讓出無障礙樹。 */
export function MaturityMeter({ axisMaturity, quiet }: MaturityMeterProps): JSX.Element {
  return (
    <span
      data-testid="maturity-meter"
      data-quiet={quiet ? "true" : "false"}
      aria-hidden={quiet ? "true" : "false"}
      style={{ ...styles.meter, opacity: quiet ? 0 : 1 }}
    >
      {AXIS_ORDER.map((axis) => {
        const tier = axisTier(axisMaturity[axis]);
        const hint = `${AXIS_LABELS[axis]}：${AXIS_STATUS_PHRASES[axis][tier]}`;
        return (
          <span
            key={axis}
            data-axis={axis}
            data-fill={TIER_FILL[tier]}
            title={hint}
            aria-label={hint}
            style={dotStyle(TIER_FILL[tier])}
          />
        );
      })}
    </span>
  );
}

const styles: Record<string, CSSProperties> = {
  ambientLine: {
    position: "fixed",
    right: 14,
    bottom: 10,
    fontSize: 12,
    color: TOKENS.textMuted,
    pointerEvents: "none", // 不可點擊、不搶焦點——它不是入口，只是餘光
    userSelect: "none",
    transition: `opacity ${AMBIENT_FADE_MS}ms ease`,
    zIndex: 10,
  },
  meter: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    transition: "opacity 400ms ease",
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: "50%",
    border: `1px solid ${TOKENS.borderStrong}`,
    flexShrink: 0,
    boxSizing: "border-box",
  },
};
