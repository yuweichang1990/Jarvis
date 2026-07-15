// @vitest-environment jsdom
//
// F3c CommandPalette 開關與無障礙測試（決策 2026-07-15 expert-fast-lane）：
// 零渲染、Ctrl/Cmd+K 開、Esc 與點外關、焦點移入與還原、選指令先收起再回呼、
// 「先別畫」可用性條件（canParkDraw=false 時變灰、按下不動作）。無障礙做法比照「？」小抄。
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CommandPalette } from "../../src/ui/CommandPalette";

afterEach(cleanup);

function pressCtrlK(): void {
  act(() => void fireEvent.keyDown(document, { key: "k", ctrlKey: true }));
}
function pressEscape(): void {
  act(() => void fireEvent.keyDown(document, { key: "Escape" }));
}

describe("CommandPalette 開關與無障礙（F3c）", () => {
  it("預設零渲染；Ctrl+K 開、Esc 關；Cmd+K 亦可開", () => {
    render(<CommandPalette onCommand={vi.fn()} canParkDraw={false} />);
    expect(screen.queryByRole("dialog")).toBeNull(); // 零渲染

    pressCtrlK();
    expect(screen.getByRole("dialog")).toBeTruthy();

    pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => void fireEvent.keyDown(document, { key: "k", metaKey: true })); // Cmd+K
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("開啟即焦點移進浮層（aria-modal）；Esc 關閉後焦點還給觸發前的元素", () => {
    render(
      <>
        <button data-testid="trigger">觸發</button>
        <CommandPalette onCommand={vi.fn()} canParkDraw={false} />
      </>,
    );
    const trigger = screen.getByTestId("trigger");
    act(() => trigger.focus());

    pressCtrlK();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true); // 焦點在浮層內

    pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger); // 焦點還原
  });

  it("點外部遮罩收起；點內容本身不收起", () => {
    render(<CommandPalette onCommand={vi.fn()} canParkDraw={false} />);
    pressCtrlK();

    fireEvent.click(screen.getByRole("dialog")); // 點內容不關
    expect(screen.queryByRole("dialog")).toBeTruthy();

    fireEvent.click(screen.getByTestId("palette-backdrop")); // 點外關
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("選到指令：先收起面板，再把 id 原樣交還 onCommand", () => {
    const onCommand = vi.fn();
    render(<CommandPalette onCommand={onCommand} canParkDraw={true} />);
    pressCtrlK();
    fireEvent.click(screen.getByTestId("palette-cmd-where-were-we"));
    expect(onCommand).toHaveBeenCalledWith("where-were-we");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("先別畫指令：canParkDraw=false 時變灰、按下不動作、面板不收起", () => {
    const onCommand = vi.fn();
    render(<CommandPalette onCommand={onCommand} canParkDraw={false} />);
    pressCtrlK();
    const park = screen.getByTestId("palette-cmd-park-it") as HTMLButtonElement;
    expect(park.disabled).toBe(true);
    fireEvent.click(park);
    expect(onCommand).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeTruthy();
  });

  it("先別畫指令：canParkDraw=true 時可用、按下交還 park-it", () => {
    const onCommand = vi.fn();
    render(<CommandPalette onCommand={onCommand} canParkDraw={true} />);
    pressCtrlK();
    const park = screen.getByTestId("palette-cmd-park-it") as HTMLButtonElement;
    expect(park.disabled).toBe(false);
    fireEvent.click(park);
    expect(onCommand).toHaveBeenCalledWith("park-it");
  });
});

// 審查發現的無障礙修補（2026-07-15）：焦點還原後備、Esc 只關最上層、Tab 焦點陷阱。
describe("CommandPalette 無障礙修補", () => {
  it("觸發鍵在關閉當下已 disabled：焦點退到 restoreFocusTo，不無聲掉到 <body>（WCAG 2.4.3）", () => {
    const fallback = { current: document.createElement("input") };
    document.body.appendChild(fallback.current);
    const trigger = <button data-testid="trigger">就畫</button>;
    const { rerender } = render(
      <>
        {trigger}
        <CommandPalette onCommand={vi.fn()} canParkDraw={false} restoreFocusTo={fallback} />
      </>,
    );
    act(() => (screen.getByTestId("trigger") as HTMLButtonElement).focus());
    pressCtrlK(); // 記下 trigger 為還原目標

    // 模擬「就畫」啟動一輪後該鍵變灰（disabled）
    rerender(
      <>
        <button data-testid="trigger" disabled>
          就畫
        </button>
        <CommandPalette onCommand={vi.fn()} canParkDraw={false} restoreFocusTo={fallback} />
      </>,
    );
    pressEscape();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(fallback.current); // 退到後備、不是 <body>
    fallback.current.remove();
  });

  it("Esc 走捕獲階段＋stopPropagation：疊在下面的另一個浮層（document 冒泡監聽）不會被一起關掉", () => {
    render(<CommandPalette onCommand={vi.fn()} canParkDraw={false} />);
    pressCtrlK();
    const dialog = screen.getByRole("dialog");
    const sibling = vi.fn(); // 模擬右側畫布「操作小抄」的 document 冒泡 Esc 監聽
    document.addEventListener("keydown", sibling);
    try {
      // Esc 從浮層內的實際焦點元素發出（真實情境的事件目標），走捕獲→目標→冒泡
      act(() => void fireEvent.keyDown(dialog, { key: "Escape" }));
      expect(screen.queryByRole("dialog")).toBeNull(); // 面板自己關了
      expect(sibling).not.toHaveBeenCalled(); // 底下的浮層沒被這次 Esc 掃到
    } finally {
      document.removeEventListener("keydown", sibling);
    }
  });

  it("焦點陷阱：Tab 在浮層內元素間循環，不逸出到背景", () => {
    render(<CommandPalette onCommand={vi.fn()} canParkDraw={true} />);
    pressCtrlK();
    const dialog = screen.getByRole("dialog");
    const buttons = within(dialog).getAllByRole("button");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];

    act(() => last.focus());
    act(() => void fireEvent.keyDown(dialog, { key: "Tab" }));
    expect(document.activeElement).toBe(first); // 最後一個 Tab → 回第一個

    act(() => first.focus());
    act(() => void fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true }));
    expect(document.activeElement).toBe(last); // 第一個 Shift+Tab → 回最後一個
  });
});
