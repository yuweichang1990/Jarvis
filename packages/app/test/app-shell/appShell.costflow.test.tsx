// @vitest-environment jsdom
//
// 費用修復包 整合測試（決策 2026-07-12 cost-chip-parameters；spec/08 §8.6 費用護欄 2、3）：
// 開場就超限（e2e 腳本把累計 10.5 美元注入真帳本，預設上限 10）→ 送一句被攔停 →
// 對話出現白話詢問＋「再花約 5 美元繼續」晶片（機器警告原文不進畫面）→ 按晶片 →
// 上限真的加 5（10→15）→ 被擋原句自動續送恰好一次 → 回覆出現 →
// 費用小燈從紅（over）轉黃（12.4／15 ≈ 0.83 ≥ 0.8）、金額與上限如實更新。
// 全程走 e2e 縫的腳本 ApiPort：零網路、零金鑰（攔停輪引擎本來就不發呼叫）。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppShell } from "../../src/app-shell/AppShell";
import { CHAT_COPY } from "../../src/ui/chatPanelTypes";
import type { CanvasMountComponent } from "../../src/ui";

afterEach(() => {
  cleanup();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
  window.localStorage.clear();
});

/** 不真渲染 Excalidraw 的畫布掛載件（本流程不畫圖）。 */
const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;

/** 三軸未達標的閒聊訊號（不產圖）。 */
const chatSignals = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
};

const USER_TEXT = "我想做全家記帳 App";
const REPLY_TEXT = "收到，我們接著聊。";

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: text } });
  fireEvent.click(screen.getByLabelText("送出"));
}

function chatText(): string {
  return screen.getByTestId("chat-messages").textContent ?? "";
}

function userBubbleCount(): number {
  return screen.queryAllByText(USER_TEXT).length;
}

function lamp(): HTMLElement {
  return screen.getByTestId("cost-lamp");
}

describe("AppShell 費用超限 × 晶片調高上限 × 原句自動續送（整合）", () => {
  it("超限攔停 → 晶片（無機器警告原文）→ 按下加 5 美元 → 續送恰好一次 → 小燈紅轉黃", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      // 開場靜態累計：10.5 美元 > 預設上限 10 → 一開場就超限
      usage: { totalTokens: 2_100_000, estimatedUSD: 10.5 },
      turns: [
        {
          signals: chatSignals,
          reply: REPLY_TEXT,
          // 續送這一輪跑完後的累計：12.4／新上限 15 ≈ 0.83 → 小燈轉黃
          usageAfter: { totalTokens: 2_480_000, estimatedUSD: 12.4 },
        },
      ],
    };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    // 0. 開場小燈就亮紅，如實顯示花費與上限（沒有任何進度或分數）
    expect(lamp().getAttribute("data-tier")).toBe("over");
    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 10.50 美元，上限 10 美元");
    expect(lamp().textContent).toContain("$10.50");

    // 1. 送一句 → 超限攔停：白話詢問＋晶片；機器警告原文不進畫面；話留著
    typeAndSend(USER_TEXT);
    const chip = await screen.findByRole(
      "button",
      { name: CHAT_COPY.raiseLimitChip },
      { timeout: 8000 },
    );
    expect(chatText()).toContain("要繼續嗎");
    expect(chatText()).not.toContain("soft_limit_exceeded");
    expect(userBubbleCount()).toBe(1);

    // 2. 按晶片（使用者明確點頭）→ 上限 10→15、原句自動續送 → 回覆出現
    await waitFor(() => expect((chip as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(chip);
    await waitFor(() => expect(chatText()).toContain(REPLY_TEXT), { timeout: 8000 });

    // 3. 恰好一次：原句兩個泡泡（被擋＋續送），腳本恰好消耗一輪、沒有多送
    expect(userBubbleCount()).toBe(2);
    expect(chatText()).not.toContain("e2e 腳本用完了");

    // 4. 晶片按過即失效（不會連按重複調高上限）
    expect((chip as HTMLButtonElement).disabled).toBe(true);

    // 5. 小燈紅轉黃：12.4／15 ≈ 0.83 ≥ 0.8 → warn；金額與新上限如實更新
    await waitFor(() => expect(lamp().getAttribute("data-tier")).toBe("warn"), { timeout: 8000 });
    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 12.40 美元，上限 15 美元");
    expect(lamp().textContent).toContain("$12.40");
  }, 30000);

  it("多句話先後被擋（審查修正 2026-07-13）：按舊晶片續送「舊那句」、按新晶片續送「新那句」，各自恰好一次", async () => {
    const SENTENCE_A = "第一句想做全家記帳";
    const SENTENCE_B = "第二句還要預算提醒";
    const REPLY_A = "先聊第一句。";
    const REPLY_B = "再聊第二句。";
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      usage: { totalTokens: 2_100_000, estimatedUSD: 10.5 }, // 開場就超過預設上限 10
      turns: [
        { signals: chatSignals, reply: REPLY_A }, // 舊晶片按下後 A 的續送
        { signals: chatSignals, reply: REPLY_B }, // 新晶片按下後 B 的續送
      ],
    };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    // 兩句先後被擋 → 畫面上同時掛著兩顆晶片
    typeAndSend(SENTENCE_A);
    await screen.findByRole("button", { name: CHAT_COPY.raiseLimitChip }, { timeout: 8000 });
    typeAndSend(SENTENCE_B);
    await waitFor(
      () => expect(screen.getAllByRole("button", { name: CHAT_COPY.raiseLimitChip })).toHaveLength(2),
      { timeout: 8000 },
    );
    const [oldChip, newChip] = screen.getAllByRole("button", { name: CHAT_COPY.raiseLimitChip });

    // 按「舊」晶片：續送它自己綁的那句（A）——不是最新的 B
    await waitFor(() => expect((oldChip as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(oldChip);
    await waitFor(() => expect(chatText()).toContain(REPLY_A), { timeout: 8000 });
    expect(screen.getAllByText(SENTENCE_A)).toHaveLength(2); // A：被擋＋續送
    expect(screen.getAllByText(SENTENCE_B)).toHaveLength(1); // B 沒被偷送
    expect((oldChip as HTMLButtonElement).disabled).toBe(true); // 按過即失效

    // 按「新」晶片：續送 B——兩句各自恰好一次，彼此獨立
    await waitFor(() => expect((newChip as HTMLButtonElement).disabled).toBe(false), { timeout: 8000 });
    fireEvent.click(newChip);
    await waitFor(() => expect(chatText()).toContain(REPLY_B), { timeout: 8000 });
    expect(screen.getAllByText(SENTENCE_B)).toHaveLength(2);
    expect(screen.getAllByText(SENTENCE_A)).toHaveLength(2); // A 沒有被再送一次
    expect(chatText()).not.toContain("e2e 腳本用完了");
  }, 30000);

  it("估價失敗的超限輪（fail-closed，審查修正 2026-07-13）：不長晶片、改給白話說明", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      // 估價失敗：exceeded 由旗標翻真——晶片加多少上限都解不了，屬於兌現不了的承諾
      usage: { totalTokens: 500_000, estimatedUSD: 3, estimationFailed: true },
      turns: [],
    };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    expect(lamp().getAttribute("data-tier")).toBe("over"); // 小燈照樣 fail-closed 亮紅

    typeAndSend(USER_TEXT);
    await waitFor(() => expect(chatText()).toContain(CHAT_COPY.costEstimateBroken), {
      timeout: 8000,
    });
    // 晶片整顆不出現（不給按不出結果的按鈕）；機器警告原文照樣不進畫面
    expect(screen.queryByRole("button", { name: CHAT_COPY.raiseLimitChip })).toBeNull();
    expect(screen.queryByTestId("chat-action-chip")).toBeNull();
    expect(chatText()).not.toContain("soft_limit_exceeded");
    expect(userBubbleCount()).toBe(1); // 話留著、沒有自動續送
  }, 30000);

  it("沒按晶片就不續送：上限不動、小燈維持紅、話頭與晶片留在原地", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      usage: { estimatedUSD: 10.5, totalTokens: 2_100_000 },
      turns: [{ signals: chatSignals, reply: REPLY_TEXT }],
    };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    typeAndSend(USER_TEXT);
    await screen.findByRole("button", { name: CHAT_COPY.raiseLimitChip }, { timeout: 8000 });

    expect(userBubbleCount()).toBe(1); // 沒有自動續送
    expect(lamp().getAttribute("data-tier")).toBe("over");
    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 10.50 美元，上限 10 美元");
    expect(chatText()).not.toContain(REPLY_TEXT); // 腳本那輪沒被消耗（沒偷跑）
  }, 30000);
});
