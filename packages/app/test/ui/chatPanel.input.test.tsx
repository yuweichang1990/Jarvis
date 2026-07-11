// @vitest-environment jsdom
//
// T-21 ChatPanel 輸入行為測試：IME 組字（e2e 第 15 條）、防重送與狀態（e2e 第 17 條）、
// 空白不送、語音交付（fillPendingText 填入待確認文字、不自動送出）。
import { createRef } from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChatPanel } from "../../src/ui/ChatPanel";
import type { ChatPanelHandle } from "../../src/ui/chatPanelTypes";
import { makeControllableRunner, scriptedRunner } from "./chatPanelHarness";

afterEach(cleanup);

function textbox(): HTMLTextAreaElement {
  return screen.getByRole("textbox") as HTMLTextAreaElement;
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "送出" }) as HTMLButtonElement;
}

/** 可注入的假時鐘：讓 IME 同窗判定不必真的等毫秒。 */
function fakeNow(start = 1000): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
}

describe("ChatPanel IME 組字（e2e 第 15 條）", () => {
  it("組字中按 Enter 不送出", () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} />);
    fireEvent.change(textbox(), { target: { value: "全家記帳" } });
    fireEvent.compositionStart(textbox());
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).not.toHaveBeenCalled();
  });

  it("組字結束後隔一段時間按 Enter 才送出（獨立的一次按鍵）", () => {
    const clock = fakeNow();
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} now={clock.now} />);
    fireEvent.change(textbox(), { target: { value: "全家記帳" } });
    fireEvent.compositionStart(textbox());
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).not.toHaveBeenCalled();

    fireEvent.compositionEnd(textbox());
    clock.advance(100); // 與組字結束不是同一次按鍵
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).toHaveBeenCalledTimes(1);
  });

  it("H1：compositionEnd 與 Enter 落在同一極短窗內（兩旗標皆 false）視為 IME 確認鍵，不送出", () => {
    const clock = fakeNow();
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} now={clock.now} />);
    fireEvent.change(textbox(), { target: { value: "全家記帳" } });
    fireEvent.compositionStart(textbox());
    fireEvent.compositionEnd(textbox()); // 組字結束，composingRef 轉 false
    // 同一 tick（時鐘未推進）緊接著 Enter，且事件不帶 isComposing 旗標
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).not.toHaveBeenCalled();
  });

  it("Enter 事件帶 isComposing 旗標時也不送出（部分 IME 只給旗標不發 composition 事件）", () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} />);
    fireEvent.change(textbox(), { target: { value: "記帳" } });
    fireEvent.keyDown(textbox(), { key: "Enter", isComposing: true });
    expect(runTurn).not.toHaveBeenCalled();
  });

  it("Shift+Enter 不送出（保留換行）", () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} />);
    fireEvent.change(textbox(), { target: { value: "第一行" } });
    fireEvent.keyDown(textbox(), { key: "Enter", shiftKey: true });
    expect(runTurn).not.toHaveBeenCalled();
  });
});

describe("ChatPanel 防重送與狀態顯示（e2e 第 17 條）", () => {
  it("回合進行中：送出鍵上鎖，且再按 Enter 不會再觸發一輪", () => {
    const controllable = makeControllableRunner();
    const runTurn = vi.fn(controllable.runner);
    render(<ChatPanel runTurn={runTurn} />);

    fireEvent.change(textbox(), { target: { value: "第一句" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).toHaveBeenCalledTimes(1);
    expect(sendButton().disabled).toBe(true); // 上鎖
    expect(screen.getByRole("status")).toBeTruthy(); // 狀態顯示

    // 回合尚未結束（未 close）時再送 → 防重送
    fireEvent.change(textbox(), { target: { value: "第二句" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).toHaveBeenCalledTimes(1);

    // 點上鎖的送出鍵也不會再觸發
    fireEvent.click(sendButton());
    expect(runTurn).toHaveBeenCalledTimes(1);
  });

  it("空白訊息不送出", () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} />);
    fireEvent.change(textbox(), { target: { value: "   " } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(runTurn).not.toHaveBeenCalled();
    expect(sendButton().disabled).toBe(true); // 空白時送出鍵也是停用
  });
});

describe("ChatPanel 語音交付介面（T-27 之後接，介面先留）", () => {
  it("fillPendingText 把辨識稿填進輸入框等確認，不自動送出", () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "done" }]));
    const ref = createRef<ChatPanelHandle>();
    render(<ChatPanel ref={ref} runTurn={runTurn} />);

    act(() => ref.current!.fillPendingText("我想做一個記帳 App"));
    expect(textbox().value).toBe("我想做一個記帳 App");
    expect(runTurn).not.toHaveBeenCalled(); // 只填入、不自動送
    expect(sendButton().disabled).toBe(false); // 有內容 → 可送
  });
});

describe("ChatPanel 卸載後掐斷串流（M1）", () => {
  it("卸載即 abort 串流的 signal，且卸載後不再拉取事件流", async () => {
    const controllable = makeControllableRunner();
    const { unmount } = render(<ChatPanel runTurn={controllable.runner} />);
    fireEvent.change(textbox(), { target: { value: "第一句" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });

    // 消費已啟動、停在第一個 next()；signal 尚未 abort
    expect(controllable.pullCount()).toBe(1);
    expect(controllable.signal()?.aborted).toBe(false);

    unmount();
    expect(controllable.signal()?.aborted).toBe(true); // 卸載即 abort

    // 卸載後即使有遲來的事件，迴圈也 break、不再拉取（pullCount 不增）
    await act(async () => controllable.push({ kind: "reply_delta", replyDelta: "遲來的" }));
    expect(controllable.pullCount()).toBe(1);
  });
});
