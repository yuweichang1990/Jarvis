// @vitest-environment jsdom
//
// D3 費用累計跨重載持久化 整合測試：組裝層把真 localStorage 接進儲存轉接層後，
// 「卸載再重掛 AppShell」（等價於重新載入頁面）要能還原三件事——
// 累計金額、token 數、以及按晶片「已同意續跑」加高過的軟上限。
// 另驗證 fail-closed：localStorage 被塞壞資料時開場歸零重計、上限退回預設。
// 全程走 e2e 縫的腳本 ApiPort：零網路、零金鑰。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppShell } from "../../src/app-shell/AppShell";
import { costStateStorageKey } from "../../src/api-client";
import { CHAT_COPY } from "../../src/ui/chatPanelTypes";
import type { CanvasMountComponent } from "../../src/ui";

afterEach(() => {
  cleanup();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
  window.localStorage.clear();
});

const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;

const chatSignals = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
};

function lamp(): HTMLElement {
  return screen.getByTestId("cost-lamp");
}

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: text } });
  fireEvent.click(screen.getByLabelText("送出"));
}

describe("AppShell 費用累計跨重載持久化（整合）", () => {
  it("超限 → 按晶片加檔（10→15）→ 續送累計 12.4 → 重掛 AppShell → 金額與已同意上限都還原", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      usage: { totalTokens: 2_100_000, estimatedUSD: 10.5 }, // 開場就超過預設上限 10
      turns: [
        {
          signals: chatSignals,
          reply: "收到，我們接著聊。",
          usageAfter: { totalTokens: 2_480_000, estimatedUSD: 12.4 },
        },
      ],
    };
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    // 走完「攔停 → 按晶片（明確同意）→ 續送」正式流程
    typeAndSend("我想做全家記帳 App");
    const chip = await screen.findByRole(
      "button",
      { name: CHAT_COPY.raiseLimitChip },
      { timeout: 8000 },
    );
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(chip);
    await waitFor(
      () => expect(lamp().getAttribute("aria-label")).toBe("這場已花約 12.40 美元，上限 15 美元"),
      { timeout: 8000 },
    );

    // 「重新載入頁面」：卸載再重掛，新腳本不注入任何 usage——畫面上的數字只能來自持久化還原
    cleanup();
    delete window.__jarvisE2E;
    window.__jarvisE2E = { turns: [] };
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 12.40 美元，上限 15 美元");
    expect(lamp().getAttribute("data-tier")).toBe("warn"); // 12.4／15 ≈ 0.83 → 黃燈，不再重問
  }, 30000);

  it("localStorage 被塞壞資料：開場歸零重計、上限退回預設 10（fail-closed）", async () => {
    window.localStorage.setItem(costStateStorageKey("design-session"), "{corrupt");
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = { turns: [] };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 0 美元，上限 10 美元");
    expect(lamp().getAttribute("data-tier")).toBe("ok");
  }, 30000);
});
