// @vitest-environment jsdom
//
// 缺金鑰溫柔引路（決策 2026-07-12 key-onboarding-auto-resume）的面板半段：
//   - key_missing 錯誤事件 → 通知泡泡（拍板白話句）＋「去設定頁放金鑰」真按鈕；
//   - 使用者那句話的泡泡保留（話頭接住，不消失）；
//   - 沒接 onOpenSettings 就不顯示按鈕（按了沒反應的死按鈕比沒有更糟）;
//   - 把手 sendText：直接送出一句（自動續送用），沿用既有防重送閘。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { ChatPanel } from "../../src/ui/ChatPanel";
import { CHAT_COPY, type ChatPanelHandle } from "../../src/ui/chatPanelTypes";
import { makeControllableRunner, scriptedRunner } from "./chatPanelHarness";

afterEach(cleanup);

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "送出" }));
}

const keyMissingEvents = [
  { kind: "error" as const, errorCode: "key_missing" as const, errorMessage: CHAT_COPY.keyMissing },
  { kind: "done" as const },
];

describe("ChatPanel 缺金鑰通知與引路按鈕", () => {
  it("key_missing 錯誤：顯示拍板白話句＋引路按鈕，按下轉呼叫 onOpenSettings", async () => {
    const onOpenSettings = vi.fn();
    render(<ChatPanel runTurn={scriptedRunner(keyMissingEvents)} onOpenSettings={onOpenSettings} />);
    typeAndSend("我想做全家記帳");

    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain(CHAT_COPY.keyMissing),
    );
    const action = screen.getByRole("button", { name: CHAT_COPY.keyMissingAction });
    fireEvent.click(action);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("使用者那句話的泡泡保留（話頭接住，不因錯誤消失）", async () => {
    render(<ChatPanel runTurn={scriptedRunner(keyMissingEvents)} onOpenSettings={() => undefined} />);
    typeAndSend("我想做全家記帳");

    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain(CHAT_COPY.keyMissing),
    );
    expect(screen.getByText("我想做全家記帳")).toBeTruthy();
  });

  it("沒接 onOpenSettings：通知照顯示，但不出現引路按鈕", async () => {
    render(<ChatPanel runTurn={scriptedRunner(keyMissingEvents)} />);
    typeAndSend("我想做全家記帳");

    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain(CHAT_COPY.keyMissing),
    );
    expect(screen.queryByRole("button", { name: CHAT_COPY.keyMissingAction })).toBeNull();
  });

  it("一般 error 事件（沒有 errorCode）不出現引路按鈕", async () => {
    render(
      <ChatPanel
        runTurn={scriptedRunner([{ kind: "error", errorMessage: "這句沒送成" }, { kind: "done" }])}
        onOpenSettings={() => undefined}
      />,
    );
    typeAndSend("隨便聊聊");
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("這句沒送成"),
    );
    expect(screen.queryByRole("button", { name: CHAT_COPY.keyMissingAction })).toBeNull();
  });
});

describe("ChatPanel 把手 sendText（自動續送）", () => {
  it("sendText 直接送出一句：runner 收到該句、使用者泡泡出現，回傳 true（真的開跑）", async () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "reply_delta", replyDelta: "收到。" }, { kind: "done" }]));
    const ref = createRef<ChatPanelHandle>();
    render(<ChatPanel ref={ref} runTurn={runTurn} />);

    expect(ref.current!.sendText("補送這句")).toBe(true);
    await waitFor(() => expect(screen.getByText("補送這句")).toBeTruthy());
    expect(runTurn).toHaveBeenCalledTimes(1);
    expect(runTurn.mock.calls[0][0]).toMatchObject({ userText: "補送這句" });
  });

  it("回合進行中呼叫 sendText：被防重送閘擋下（不開第二輪），回傳 false 讓呼叫端保住暫存", async () => {
    const controllable = makeControllableRunner();
    const runTurn = vi.fn(controllable.runner);
    const ref = createRef<ChatPanelHandle>();
    render(<ChatPanel ref={ref} runTurn={runTurn} />);

    typeAndSend("第一句"); // 回合開跑、尚未 close → running 中
    expect(ref.current!.sendText("插隊的一句")).toBe(false); // 閘門如實回報：沒送出去
    expect(runTurn).toHaveBeenCalledTimes(1); // 防重送閘擋下
    expect(screen.queryByText("插隊的一句")).toBeNull();
  });
});
