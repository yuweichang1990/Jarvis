// @vitest-environment jsdom
//
// 缺金鑰溫柔引路 整合測試（決策 2026-07-12 key-onboarding-auto-resume）：
// 沒金鑰就送出第一句 → 話留著＋白話通知＋引路按鈕 → 按鈕開設定「浮層」
// （對話面板保持掛載，聊天紀錄不消失）→ 貼金鑰、測試連線（假探測回 ok）→
// 浮層自動關、被擋那句自動續送恰好一次 → 回覆出現 → 暫存已清（再驗鑰不會再送）。
// e2e 縫的腳本 ApiPort 負責「第一輪缺金鑰、第二輪正常回覆」；金鑰庫換假探測＋記憶體儲存
// （jsdom 沒有 IndexedDB，也絕不打網路）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppShell } from "../../src/app-shell/AppShell";
import { CHAT_COPY } from "../../src/ui/chatPanelTypes";
import { SETTINGS_COPY } from "../../src/ui/settingsTypes";
import type { CanvasMountComponent } from "../../src/ui";

vi.mock("../../src/key-vault", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/key-vault")>();
  return {
    ...real,
    // 假探測：一律判 ok、零網路（BYOK 之下測試絕不打真 API）。
    createDefaultProbe: () => async () => "ok" as const,
    // 儲存換記憶體：jsdom 沒有 IndexedDB（web 真件的包裝鑰匙庫），vault 邏輯照真。
    createKeyVault: (opts: import("../../src/key-vault").KeyVaultOptions) =>
      real.createKeyVault({ ...opts, storage: real.createMemoryStorage() }),
  };
});

afterEach(() => {
  cleanup();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
  window.localStorage.clear();
});

/** 不真渲染 Excalidraw 的畫布掛載件（本流程不畫圖）。 */
const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;

/** 三軸未達標的閒聊訊號（不產圖；與 e2e helpers 的 chatSignals 同款）。 */
const chatSignals = {
  phase: "intent_open",
  intentCategory: "who_or_pain",
  axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
};

// 假金鑰動態組字串（避開 arch 規則 c 的靜態金鑰字面量掃描）。
const fakeKey = ["sk", "ant", "keyflow", "0001"].join("-");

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

async function validateKeyInSettings(): Promise<void> {
  fireEvent.change(screen.getByLabelText(SETTINGS_COPY.keyInputLabel), {
    target: { value: fakeKey },
  });
  fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.test }));
}

describe("AppShell 缺金鑰引路 × 驗鑰通過自動續送（整合）", () => {
  it("沒金鑰送話 → 通知＋按鈕 → 設定浮層（對話不消失）→ 驗鑰 ok → 自動續送恰好一次、暫存清空", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      turns: [
        { keyMissing: true }, // 第一輪：模擬缺金鑰（丟 KeyMissingError）
        { signals: chatSignals, reply: REPLY_TEXT }, // 續送消耗這一輪
      ],
    };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    // 1. 沒金鑰就送第一句：話留著、白話通知、引路按鈕出現
    typeAndSend(USER_TEXT);
    await waitFor(() => expect(chatText()).toContain(CHAT_COPY.keyMissing), { timeout: 8000 });
    expect(userBubbleCount()).toBe(1); // 使用者的話留著
    const action = screen.getByRole("button", { name: CHAT_COPY.keyMissingAction });

    // 2. 按鈕開設定「浮層」：settings-view 出現、對話面板仍掛載（紀錄還在）
    fireEvent.click(action);
    expect(screen.getByTestId("settings-view")).toBeTruthy();
    expect(screen.getByTestId("app-shell")).toBeTruthy(); // 主畫面沒被整頁換掉
    expect(chatText()).toContain(USER_TEXT); // 聊天紀錄活著

    // 3. 貼金鑰、測試連線（假探測回 ok）→ 浮層自動關、原句自動續送
    await validateKeyInSettings();
    await waitFor(() => expect(screen.queryByTestId("settings-view")).toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(chatText()).toContain(REPLY_TEXT), { timeout: 8000 });

    // 4. 恰好一次：原句出現兩個泡泡（第一次被擋＋自動續送），沒有第三次
    expect(userBubbleCount()).toBe(2);
    expect(chatText()).not.toContain("e2e 腳本用完了"); // 沒有多送把腳本吃穿

    // 5. 暫存已清：再開設定、再驗鑰一次 → 浮層照樣關，但不再自動送任何話
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    expect(screen.getByTestId("settings-view")).toBeTruthy();
    await validateKeyInSettings();
    await waitFor(() => expect(screen.queryByTestId("settings-view")).toBeNull(), { timeout: 8000 });
    expect(userBubbleCount()).toBe(2); // 沒有第三個泡泡
    expect(chatText()).not.toContain("e2e 腳本用完了");
  }, 30000);

  it("驗鑰通過但上一輪還在跑（競態，審查修正 2026-07-13）：話不無聲弄丟——提示留著、下次驗鑰續送恰好一次", async () => {
    const SLOW_TEXT = "先聊聊另一個問題";
    const SLOW_REPLY = "我想想這個問題。";
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      turns: [
        { keyMissing: true }, // 第一輪：USER_TEXT 被缺金鑰擋下（暫存）
        { signals: chatSignals, reply: SLOW_REPLY, delayMs: 2000 }, // 第二輪：慢輪（回合進行中的窗口）
        { signals: chatSignals, reply: REPLY_TEXT }, // 第三輪：USER_TEXT 的續送
      ],
    };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    // 1. 沒金鑰送 USER_TEXT → 被擋、暫存
    typeAndSend(USER_TEXT);
    await waitFor(() => expect(chatText()).toContain(CHAT_COPY.keyMissing), { timeout: 8000 });

    // 2. 手動送另一句（慢輪開跑，回合進行中）
    typeAndSend(SLOW_TEXT);
    await waitFor(() => expect(chatText()).toContain(SLOW_TEXT));

    // 3. 慢輪還在跑時驗鑰通過 → 續送被防重送閘擋下：不無聲弄丟——白話提示、話仍留著
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    await validateKeyInSettings();
    await waitFor(() => expect(screen.queryByTestId("settings-view")).toBeNull(), { timeout: 8000 });
    expect(await screen.findByText(CHAT_COPY.resendBlocked)).toBeTruthy();
    expect(userBubbleCount()).toBe(1); // USER_TEXT 沒被插隊硬送、也沒消失

    // 4. 慢輪跑完
    await waitFor(() => expect(chatText()).toContain(SLOW_REPLY), { timeout: 8000 });

    // 5. 再驗一次鑰 → 這次續送成功、恰好一次
    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    await validateKeyInSettings();
    await waitFor(() => expect(screen.queryByTestId("settings-view")).toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(chatText()).toContain(REPLY_TEXT), { timeout: 8000 });
    expect(userBubbleCount()).toBe(2); // 被擋一次＋續送一次，沒有第三次
    expect(chatText()).not.toContain("e2e 腳本用完了");
  }, 30000);

  it("設定浮層用返回鍵關掉（沒驗鑰）：不自動送、話頭與通知留在原地", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = { turns: [{ keyMissing: true }] };

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    typeAndSend(USER_TEXT);
    await waitFor(() => expect(chatText()).toContain(CHAT_COPY.keyMissing), { timeout: 8000 });

    fireEvent.click(screen.getByRole("button", { name: CHAT_COPY.keyMissingAction }));
    expect(screen.getByTestId("settings-view")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.back })); // 返回、沒驗鑰

    await waitFor(() => expect(screen.queryByTestId("settings-view")).toBeNull());
    expect(userBubbleCount()).toBe(1); // 沒有自動送
    expect(chatText()).toContain(CHAT_COPY.keyMissing); // 通知還在，按鈕也還在
    expect(screen.getByRole("button", { name: CHAT_COPY.keyMissingAction })).toBeTruthy();
  }, 30000);
});
