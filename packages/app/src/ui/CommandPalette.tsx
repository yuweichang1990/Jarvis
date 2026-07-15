// F3c 命令面板浮層（決策 2026-07-15 expert-fast-lane）。
//
// 白話：熟手按 Ctrl+K（Mac 是 Cmd+K）叫出一張小小的指令清單，挑一條就做那件事，
// 按 Esc 或點旁邊空白就收起。新手不叫它出來時，這個元件什麼都不畫（零渲染）——
// 不搶注意、不占版面。無障礙（焦點管理、aria、Esc、點外關）比照「？」操作小抄的做法。
//
// 指令按下要做什麼是決定性映射（commandPalette.ts 的 resolvePaletteAction，不經 LLM）；
// 這裡只管開關與呈現，把選到的指令 id 原樣交還 onCommand。刻意不提供任何「跳到某階段」的
// 指令——階段推進靠感知不靠宣告（不變式 11）。
import { useEffect, useRef, useState, type RefObject } from "react";
import { PALETTE_COMMANDS, PALETTE_COPY, type PaletteCommandId } from "./commandPaletteActions";
import { TOKENS } from "./theme";

export interface CommandPaletteProps {
  /** 選到一條指令的轉呼叫（面板已先收起，再把 id 交還）。 */
  onCommand: (id: PaletteCommandId) => void;
  /** 「先別畫」是否可用（剛交付過一張圖）；不可用時該指令變灰、按下不動作。 */
  canParkDraw: boolean;
  /**
   * 關閉時的焦點後備目標（通常是聊天輸入框）：觸發鍵在關閉當下已 disabled 或已卸載
   * （例：按「就畫」後該鍵變灰、按「先別畫」後該鍵隨圖交付狀態消失）時，焦點還原到這裡，
   * 不讓焦點無聲掉到 <body>（WCAG 2.4.3）。沒提供就退而不動焦點。
   */
  restoreFocusTo?: RefObject<HTMLElement | null>;
}

/** 是不是 Ctrl+K／Cmd+K（大小寫都收）。 */
function isPaletteHotkey(event: KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && (event.key === "k" || event.key === "K");
}

/** 元素現在能不能程式聚焦：還在 DOM 上、且沒被 disabled。 */
function isFocusable(el: HTMLElement | null): el is HTMLElement {
  return el !== null && el.isConnected && !(el as HTMLButtonElement).disabled;
}

/** 浮層內可 Tab 的元素（依 DOM 順序）：關閉鍵與各指令鍵，跳過 disabled。 */
function focusableWithin(root: HTMLElement | null): HTMLElement[] {
  if (root === null) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("button")).filter(
    (el) => !(el as HTMLButtonElement).disabled,
  );
}

export function CommandPalette({ onCommand, canParkDraw, restoreFocusTo }: CommandPaletteProps) {
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null); // 開啟前有焦點的元素，關閉時還原

  // 全域熱鍵：Ctrl/Cmd+K 開關；開著時 Esc 收起。掛在 document 的「捕獲階段」——
  // 這樣同一畫面若另有浮層（右側畫布的操作小抄，Esc 走冒泡）疊在下面，本面板開著時
  // 先吃到 Esc 並 stopPropagation，只關最上層的面板、不會一次連底下的小抄一起關掉。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isPaletteHotkey(event)) {
        event.preventDefault();
        if (!open) triggerRef.current = document.activeElement as HTMLElement | null;
        setOpen((v) => !v);
      } else if (event.key === "Escape" && open) {
        event.stopPropagation(); // 只關本面板，不讓底下的浮層也吃到這次 Esc
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  // 開啟即把焦點移進浮層；關閉即還給觸發前的元素。觸發鍵若在關閉當下已 disabled／卸載，
  // 退到 restoreFocusTo（聊天輸入框），不讓焦點無聲掉到 <body>。從未開過（triggerRef 為
  // null）就不動焦點——避免元件一掛載就把焦點搶到輸入框。
  useEffect(() => {
    if (open) {
      sheetRef.current?.focus();
      return;
    }
    if (triggerRef.current === null) return;
    if (isFocusable(triggerRef.current)) triggerRef.current.focus();
    else restoreFocusTo?.current?.focus?.();
  }, [open, restoreFocusTo]);

  if (!open) return null; // 零渲染：沒叫出來時什麼都不畫

  const pick = (id: PaletteCommandId, disabled: boolean): void => {
    if (disabled) return; // 可用性條件不成立：不動作（fail-closed）
    setOpen(false);
    onCommand(id);
  };

  // 焦點陷阱：模態浮層裡按 Tab 只在浮層內元素間循環，不逸出到背景（背景以 aria-modal
  // 宣告為 inert，但鍵盤 Tab 不受 aria-modal 約束，得自己圈住）。
  const onSheetKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Tab") return;
    const items = focusableWithin(sheetRef.current);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey && (active === first || active === sheetRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div data-testid="palette-backdrop" style={styles.backdrop} onClick={() => setOpen(false)}>
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="指令面板"
        tabIndex={-1}
        style={styles.sheet}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onSheetKeyDown}
      >
        <div style={styles.header}>
          <h2 style={styles.title}>{PALETTE_COPY.title}</h2>
          <button type="button" aria-label="關閉指令面板" style={styles.close} onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
        <ul style={styles.list}>
          {PALETTE_COMMANDS.map((cmd) => {
            const disabled = cmd.needsParkable === true && !canParkDraw;
            return (
              <li key={cmd.id}>
                <button
                  type="button"
                  data-testid={`palette-cmd-${cmd.id}`}
                  style={disabled ? { ...styles.cmd, ...styles.cmdDisabled } : styles.cmd}
                  disabled={disabled}
                  onClick={() => pick(cmd.id, disabled)}
                >
                  <span style={styles.cmdLabel}>{cmd.label}</span>
                  <span style={styles.cmdDesc}>{cmd.desc}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <p style={styles.footer}>{PALETTE_COPY.hint}</p>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: "fixed",
    inset: 0,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingTop: "12vh",
    background: TOKENS.scrim,
    zIndex: 40,
  },
  sheet: {
    width: "min(92%, 460px)",
    maxHeight: "70%",
    overflowY: "auto",
    background: TOKENS.surface,
    borderRadius: 12,
    boxShadow: TOKENS.shadowSheet,
    padding: "14px 16px",
    fontFamily: "system-ui, sans-serif",
    color: TOKENS.text,
    outline: "none",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  title: { margin: 0, fontSize: 15, color: TOKENS.textSecondary },
  close: {
    border: "none",
    background: "transparent",
    fontSize: 20,
    lineHeight: 1,
    cursor: "pointer",
    color: TOKENS.textSecondary,
  },
  list: { listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 4 },
  cmd: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 2,
    width: "100%",
    textAlign: "left",
    padding: "8px 10px",
    borderRadius: 8,
    border: `1px solid ${TOKENS.border}`,
    background: TOKENS.surface,
    color: TOKENS.text,
    cursor: "pointer",
  },
  cmdDisabled: { opacity: 0.4, cursor: "not-allowed" },
  cmdLabel: { fontSize: 15, fontWeight: 600 },
  cmdDesc: { fontSize: 12, color: TOKENS.textSecondary },
  footer: { margin: "10px 0 0", fontSize: 12, color: TOKENS.textSecondary },
};
