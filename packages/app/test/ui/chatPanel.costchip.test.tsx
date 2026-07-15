// @vitest-environment jsdom
//
// 費用晶片的面板半段（決策 2026-07-12 cost-chip-parameters；審查修正 2026-07-13）：
//   - action 事件 → 訊息下方長出「再花約 5 美元繼續」真按鈕，按下把整顆 action
//     （含身分鍵 stashKey）轉呼叫 onAction；
//   - 按過即失效（防連按重複調高上限）；回合進行中也不可按；
//   - onAction 明確回 false（按壓沒被吃下，例：續送被防重送閘擋下）→ 晶片保持可按，
//     話不無聲弄丟；回 true 或沒回傳 → 按過即失效（fail-closed，不讓晶片連按加檔）；
//   - 沒接 onAction 就不顯示晶片（死按鈕比沒有更糟，同缺金鑰引路按鈕的原則）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatPanel } from "../../src/ui/ChatPanel";
import { CHAT_COPY, type ChatTurnEvent } from "../../src/ui/chatPanelTypes";
import { makeControllableRunner, scriptedRunner } from "./chatPanelHarness";

afterEach(cleanup);

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "送出" }));
}

const CHIP_ACTION = {
  id: "raise-soft-limit" as const,
  label: CHAT_COPY.raiseLimitChip,
  stashKey: "cost-chip-1",
};

const blockedEvents: ChatTurnEvent[] = [
  { kind: "reply_delta", replyDelta: "這場已經花了約 10.50 美元，到了單場提醒上限。要繼續嗎？" },
  { kind: "action", action: CHIP_ACTION },
  { kind: "done" },
];

describe("ChatPanel 費用晶片", () => {
  it("action 事件 → 晶片出現（拍板文案），按下把整顆 action（含 stashKey）轉呼叫 onAction 且按過即失效", async () => {
    const onAction = vi.fn(() => true);
    render(<ChatPanel runTurn={scriptedRunner(blockedEvents)} onAction={onAction} />);
    typeAndSend("我想做全家記帳");

    const chip = await screen.findByRole("button", { name: CHAT_COPY.raiseLimitChip });
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false)); // 回合收尾後可按

    fireEvent.click(chip);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(CHIP_ACTION); // 整顆 action 原樣帶回（含身分鍵）

    // 按過即失效：再點不再轉呼叫
    expect((chip as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(chip);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("onAction 沒回傳（舊式 void 處理器）：仍按過即失效——fail-closed，不讓晶片連按加檔", async () => {
    const onAction = vi.fn(() => undefined);
    render(<ChatPanel runTurn={scriptedRunner(blockedEvents)} onAction={onAction} />);
    typeAndSend("我想做全家記帳");

    const chip = await screen.findByRole("button", { name: CHAT_COPY.raiseLimitChip });
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(chip);
    expect((chip as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(chip);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("onAction 明確回 false（按壓沒被吃下）：晶片保持可按，再按會再轉呼叫——話不無聲弄丟", async () => {
    // 模擬組裝層的閘門拒絕：第一次續送被防重送閘擋下（回 false），第二次成功（回 true）。
    const onAction = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<ChatPanel runTurn={scriptedRunner(blockedEvents)} onAction={onAction} />);
    typeAndSend("我想做全家記帳");

    const chip = await screen.findByRole("button", { name: CHAT_COPY.raiseLimitChip });
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(chip); // 沒被吃下 → 不失效
    expect((chip as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(chip); // 這次被吃下 → 失效
    expect(onAction).toHaveBeenCalledTimes(2);
    expect((chip as HTMLButtonElement).disabled).toBe(true);
  });

  it("回合進行中晶片不可按；回合收尾後才解鎖", async () => {
    const controllable = makeControllableRunner();
    render(<ChatPanel runTurn={controllable.runner} onAction={() => undefined} />);
    typeAndSend("我想做全家記帳");

    controllable.push({ kind: "reply_delta", replyDelta: "要繼續嗎？" });
    controllable.push({ kind: "action", action: CHIP_ACTION });
    const chip = await screen.findByRole("button", { name: CHAT_COPY.raiseLimitChip });
    expect((chip as HTMLButtonElement).disabled).toBe(true); // 回合還在跑

    controllable.push({ kind: "done" });
    controllable.close();
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false));
  });

  it("沒接 onAction：晶片整顆不出現（訊息本文照常顯示）", async () => {
    render(<ChatPanel runTurn={scriptedRunner(blockedEvents)} />);
    typeAndSend("我想做全家記帳");

    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("要繼續嗎"),
    );
    expect(screen.queryByRole("button", { name: CHAT_COPY.raiseLimitChip })).toBeNull();
    expect(screen.queryByTestId("chat-action-chip")).toBeNull();
  });
});
