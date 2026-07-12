// @vitest-environment jsdom
//
// ChatPanel 進度膠囊與定稿替換（決策 2026-07-12 streaming-optimistic-display）：
//   a. 膠囊照 step 事件換句（保底句 → 五步拍板句），維持 role="status" aria-live="polite"；
//   b. 不產圖的步序（sanitize→perceive→gate→save）全程不出現「動筆中」，不假裝畫圖；
//   c. 產圖輪 draw 步亮「動筆中」；
//   d. reply_replace 把整泡換成定稿（不是接在尾巴）；
//   e. done 後膠囊收起（step 清空、running 結束）。
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatPanel } from "../../src/ui/ChatPanel";
import { CHAT_COPY, type TurnStep } from "../../src/ui/chatPanelTypes";
import { makeControllableRunner } from "./chatPanelHarness";

afterEach(cleanup);

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "送出" }));
}

function capsuleText(): string {
  return screen.getByTestId("step-capsule").textContent ?? "";
}

describe("ChatPanel 進度膠囊", () => {
  it("步驟事件還沒到：膠囊顯示保底句「思考中」；step 事件到後換拍板句", async () => {
    const controllable = makeControllableRunner();
    render(<ChatPanel runTurn={controllable.runner} />);
    typeAndSend("想做全家記帳 App");

    // 保底句（step 還沒到）
    expect(capsuleText()).toBe(CHAT_COPY.thinkingPill);
    // 無障礙屬性維持：role="status" aria-live="polite"
    const capsule = screen.getByTestId("step-capsule");
    expect(capsule.getAttribute("role")).toBe("status");
    expect(capsule.getAttribute("aria-live")).toBe("polite");

    await act(async () => controllable.push({ kind: "step", step: "sanitize" }));
    expect(capsuleText()).toBe("正在讀你剛說的");
    await act(async () => controllable.push({ kind: "step", step: "gate" }));
    expect(capsuleText()).toBe("在想這需要哪張圖");
    await act(async () => controllable.push({ kind: "step", step: "save" }));
    expect(capsuleText()).toBe("記進卷宗");

    await act(async () => controllable.push({ kind: "done" }));
    await act(async () => controllable.close());
    await waitFor(() => expect(screen.queryByTestId("step-capsule")).toBeNull()); // 膠囊收起
  });

  it("不產圖的步序：全程不出現「動筆中」（膠囊不假裝畫圖）", async () => {
    const controllable = makeControllableRunner();
    render(<ChatPanel runTurn={controllable.runner} />);
    typeAndSend("先聊聊");

    const nonDrawSteps: TurnStep[] = ["sanitize", "perceive", "gate", "save"];
    for (const step of nonDrawSteps) {
      await act(async () => controllable.push({ kind: "step", step }));
      expect(capsuleText()).not.toBe("動筆中");
    }
    await act(async () => controllable.push({ kind: "done" }));
    await act(async () => controllable.close());
    await waitFor(() => expect(screen.queryByTestId("step-capsule")).toBeNull());
  });

  it("產圖輪：draw 步亮「動筆中」", async () => {
    const controllable = makeControllableRunner();
    render(<ChatPanel runTurn={controllable.runner} />);
    typeAndSend("畫吧");

    await act(async () => controllable.push({ kind: "step", step: "gate" }));
    expect(capsuleText()).toBe("在想這需要哪張圖");
    await act(async () => controllable.push({ kind: "step", step: "draw" }));
    expect(capsuleText()).toBe("動筆中");
    await act(async () => controllable.close());
  });

  it("reply_replace：整泡換成定稿，暫定稿不殘留（樂觀顯示的回滾）", async () => {
    const controllable = makeControllableRunner();
    render(<ChatPanel runTurn={controllable.runner} />);
    typeAndSend("問我一件事");

    await act(async () => controllable.push({ kind: "reply_delta", replyDelta: "誰會用？" }));
    await act(async () => controllable.push({ kind: "reply_delta", replyDelta: "多久記一次？" }));
    expect(screen.getByTestId("chat-stream").textContent ?? "").toBe("誰會用？多久記一次？");

    await act(async () =>
      controllable.push({ kind: "reply_replace", replyText: "先聊聊誰會用這個帳本。" }),
    );
    const bubble = screen.getByTestId("chat-stream").textContent ?? "";
    expect(bubble).toBe("先聊聊誰會用這個帳本。"); // 整段替換
    expect(bubble).not.toContain("多久記一次"); // 暫定稿不殘留

    await act(async () => controllable.push({ kind: "done" }));
    await act(async () => controllable.close());
  });
});
