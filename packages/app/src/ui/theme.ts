// 佈景主題的決定性核心（決策 2026-07-12 revoke-theme-exemption）。
//
// 白話：這裡回答三個小問題，全部不碰畫面——
//   1. 「外觀偏好＋系統喜好 → 該用哪個主題？」（resolveTheme，純函式）
//   2. 「系統現在偏好深色嗎？減少動態嗎？」（prefersDarkScheme／prefersReducedMotion，
//      沒有 matchMedia 的環境如 jsdom 一律保守回 false）
//   3. 「元件要用什麼顏色？」（TOKENS 常數，值都是 'var(--color-…)'，實際色碼住 tokens.css）
//
// 命名刻意用 UiTheme／data-theme：Mermaid 圖表主題（spec/08 AnchoredGesture 的 theme
// 屬性）是另一個概念，不共用名字避免混淆。
import type { Appearance } from "./settingsTypes";

/** App 介面的佈景主題（與 Mermaid 圖表主題無關）。 */
export type UiTheme = "light" | "dark";

/**
 * 外觀偏好對應主題（決定性純函式；六格真值表見 theme.test.ts）：
 * 指名淺／深就照辦，「跟隨系統」才看系統喜好。
 */
export function resolveTheme(appearance: Appearance, systemPrefersDark: boolean): UiTheme {
  if (appearance === "dark") return "dark";
  if (appearance === "light") return "light";
  return systemPrefersDark ? "dark" : "light";
}

/** 讀系統的深色喜好；沒有 matchMedia（如 jsdom）時保守回 false（淺色保底）。 */
export function prefersDarkScheme(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** 讀系統的減少動態偏好；沒有 matchMedia（如 jsdom）時保守回 false。 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 監看系統深色喜好的變化（外觀選「跟隨系統」時 AppShell 掛這個）。
 * 回傳解除函式；沒有 matchMedia 的環境回傳空解除函式（掛了等於沒掛，不炸測試環境）。
 */
export function watchSystemDark(onChange: (dark: boolean) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const listener = (event: MediaQueryListEvent): void => onChange(event.matches);
  if (typeof query.addEventListener !== "function") return () => undefined;
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/**
 * 第三層：元件層顏色常數。元件的 style 物件一律引用這裡，不寫死色碼；
 * 值全是 CSS 變數引用，實際色碼（含深色覆寫）住 tokens.css 的前兩層。
 */
export const TOKENS = {
  surface: "var(--color-surface)",
  surfaceMuted: "var(--color-surface-muted)",
  surfaceStrong: "var(--color-surface-strong)",
  text: "var(--color-text)",
  textSecondary: "var(--color-text-secondary)",
  textMuted: "var(--color-text-muted)",
  border: "var(--color-border)",
  borderStrong: "var(--color-border-strong)",
  accent: "var(--color-accent)",
  accentText: "var(--color-accent-text)",
  onAccent: "var(--color-on-accent)",
  danger: "var(--color-danger)",
  dangerText: "var(--color-danger-text)",
  onDanger: "var(--color-on-danger)",
  dangerSurface: "var(--color-danger-surface)",
  warning: "var(--color-warning)",
  warningText: "var(--color-warning-text)",
  warningSurface: "var(--color-warning-surface)",
  success: "var(--color-success)",
  successText: "var(--color-success-text)",
  successSurface: "var(--color-success-surface)",
  bannerWarnSurface: "var(--color-banner-warn-surface)",
  bannerWarnText: "var(--color-banner-warn-text)",
  bannerOkSurface: "var(--color-banner-ok-surface)",
  bannerOkText: "var(--color-banner-ok-text)",
  chipSurface: "var(--color-chip-surface)",
  overlaySurface: "var(--color-overlay-surface)",
  overlayText: "var(--color-overlay-text)",
  overlayButton: "var(--color-overlay-button)",
  scrim: "var(--color-scrim)",
  shadowDrawer: "var(--shadow-drawer)",
  shadowSheet: "var(--shadow-sheet)",
} as const;
