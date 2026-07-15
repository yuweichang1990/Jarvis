// 「？」操作小抄浮層（T-22，e2e 翻譯表第 28 條）。
//
// 白話：畫布右上角那顆「？」點下去，浮出一張小抄，講「筆和手指各管什麼」與幾個基本操作，
// 按 Esc 或點旁邊空白處就收起。內容用白話寫，不宣告任何「模式」，只講怎麼動手。
import { useEffect, useRef } from "react";
import { TOKENS } from "./theme";

/** 小抄內容：pen-only 分工＋畫布基本操作。純資料，方便單獨檢視與日後調文案。 */
const PEN_FINGER_ROLES: string[] = [
  "筆：直接畫——選好工具（框、箭頭、文字）就畫那個；預設是選取，點一下就能挑東西。",
  "手指：只負責移動畫面、兩指縮放，不會留下筆跡（所以手掌靠著也不會誤畫）。",
];

const BASIC_OPERATIONS: string[] = [
  "拉一條線靠近方框，會自動黏上；之後框搬家，線會跟著走。",
  "在空白處雙擊就能打字，加一個文字。",
  "東西選起來就能搬、能刪；上一步、下一步隨時反悔。",
];

export interface CheatSheetOverlayProps {
  /** 關閉小抄（Esc、點外部遮罩、點關閉鍵都走這條）。 */
  onClose: () => void;
}

export function CheatSheetOverlay({ onClose }: CheatSheetOverlayProps) {
  const sheetRef = useRef<HTMLDivElement>(null);

  // Esc 收起：掛在 document 上，浮層開著才聽，收起即卸除。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // 開啟即把焦點移進浮層（sheet 本身 tabIndex=-1 可程式聚焦），鍵盤／報讀器使用者不會卡在
  // 浮層外。焦點如何還給觸發鍵（「？」）由 CanvasHost 於 onClose 負責。
  useEffect(() => {
    sheetRef.current?.focus();
  }, []);

  return (
    <div
      data-testid="cheatsheet-backdrop"
      style={styles.backdrop}
      onClick={onClose}
    >
      {/* 點內容本身不關（只有點到外圍遮罩才關）；用 stopPropagation 攔住冒泡。 */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="操作小抄"
        tabIndex={-1}
        style={styles.sheet}
        onClick={(event) => event.stopPropagation()}
      >
        <div style={styles.header}>
          <h2 style={styles.title}>操作小抄</h2>
          <button type="button" aria-label="關閉小抄" style={styles.close} onClick={onClose}>
            ×
          </button>
        </div>

        <section style={styles.section}>
          <h3 style={styles.sectionTitle}>筆與手指的分工</h3>
          <ul style={styles.list}>
            {PEN_FINGER_ROLES.map((line) => (
              <li key={line} style={styles.item}>{line}</li>
            ))}
          </ul>
        </section>

        <section style={styles.section}>
          <h3 style={styles.sectionTitle}>常用操作</h3>
          <ul style={styles.list}>
            {BASIC_OPERATIONS.map((line) => (
              <li key={line} style={styles.item}>{line}</li>
            ))}
          </ul>
        </section>

        <p style={styles.footer}>按 Esc 或點旁邊空白處，就能收起這張小抄。</p>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: TOKENS.scrim,
    zIndex: 20,
  },
  sheet: {
    maxWidth: 420,
    width: "min(90%, 420px)",
    maxHeight: "80%",
    overflowY: "auto",
    background: TOKENS.surface,
    borderRadius: 12,
    boxShadow: TOKENS.shadowSheet,
    padding: "16px 20px",
    fontFamily: "system-ui, sans-serif",
    color: TOKENS.text,
    outline: "none", // 焦點是程式移入的容器，不顯示鍵盤導覽外框
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  title: { margin: 0, fontSize: 17 },
  close: {
    border: "none",
    background: "transparent",
    fontSize: 22,
    lineHeight: 1,
    cursor: "pointer",
    color: TOKENS.textSecondary,
  },
  section: { marginTop: 12 },
  sectionTitle: { margin: "0 0 6px", fontSize: 14, color: TOKENS.text },
  list: { margin: 0, paddingLeft: 18 },
  item: { fontSize: 14, lineHeight: 1.6, color: TOKENS.text },
  footer: { marginTop: 14, marginBottom: 0, fontSize: 13, color: TOKENS.textSecondary },
};
