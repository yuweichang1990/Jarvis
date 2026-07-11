// @vitest-environment jsdom
//
// T-22 CanvasHost「？」小抄測試（e2e 翻譯表第 28 條的元件級先行；Playwright 版留 T-25）。
// 驗收：按「？」開小抄、內容是 pen-only 分工與基本操作、Esc 收起、點外部空白收起。
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CanvasHost } from "../../src/ui/CanvasHost";
import { makeStubMount } from "./canvasHostHarness";

afterEach(cleanup);

function renderHost() {
  const { StubMount } = makeStubMount();
  return render(<CanvasHost mount={StubMount} bindApi={vi.fn()} />);
}

describe("CanvasHost 「？」小抄", () => {
  it("預設不顯示小抄；按「？」後顯示，且內容含 pen-only 分工與基本操作", () => {
    renderHost();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "操作小抄" }));

    const sheet = screen.getByRole("dialog");
    expect(sheet).toBeTruthy();
    const text = sheet.textContent ?? "";
    expect(text).toContain("筆"); // 筆負責畫
    expect(text).toContain("手指"); // 手指負責移動與縮放
    expect(text).toContain("Esc"); // 收起提示
  });

  it("按 Esc 收起小抄", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: "操作小抄" }));
    expect(screen.queryByRole("dialog")).toBeTruthy();

    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("點小抄外部的空白遮罩收起；點內容本身不收起", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: "操作小抄" }));

    // 點內容本身不關
    fireEvent.click(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).toBeTruthy();

    // 點外部遮罩才關
    fireEvent.click(screen.getByTestId("cheatsheet-backdrop"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("H1：開啟後焦點落在浮層內（aria-modal）；Esc 關閉後焦點回到「？」鍵", () => {
    renderHost();
    const help = screen.getByRole("button", { name: "操作小抄" });
    act(() => help.focus()); // 模擬點擊／鍵盤後焦點在觸發鍵（jsdom click 不自動 focus）

    fireEvent.click(help);
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true); // 焦點在浮層內

    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(help); // 焦點還給「？」鍵
  });
});
