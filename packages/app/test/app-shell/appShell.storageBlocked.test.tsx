// @vitest-environment jsdom
//
// B2（D3 追修）：瀏覽器封鎖網站資料時，window.localStorage「屬性存取本身」就會拋
// SecurityError——不是 getItem/setItem 失敗，而是連摸一下 localStorage 這個屬性都炸。
// 組裝層（buildWiring）在 render 期間同步摸這個屬性，等於整個 app 開場即白畫面。
// 這裡驗證：封鎖網站資料時 app 照常渲染、費用退純記憶體儲存件（只記本次、本場照記）。
// 全程走 e2e 縫的腳本 ApiPort：零網路、零金鑰。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppShell } from "../../src/app-shell/AppShell";
import type { CanvasMountComponent } from "../../src/ui";

const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;

// 原始 localStorage 屬性描述子：測試結束一定要擺回去，否則其他測試檔會被波及。
const ORIGINAL_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, "localStorage");

/** 模擬「封鎖網站資料」：把 localStorage 換成一摸就拋 SecurityError 的存取器。 */
function blockLocalStorage(): void {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get(): Storage {
      throw new DOMException("Access is denied for this document.", "SecurityError");
    },
  });
}

function restoreLocalStorage(): void {
  if (ORIGINAL_DESCRIPTOR !== undefined) {
    Object.defineProperty(window, "localStorage", ORIGINAL_DESCRIPTOR);
  } else {
    delete (window as { localStorage?: Storage }).localStorage;
  }
}

afterEach(() => {
  restoreLocalStorage(); // 先擺回真 localStorage，cleanup 與後續測試才不會踩雷
  cleanup();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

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

describe("AppShell 在瀏覽器封鎖網站資料時（B2：屬性存取拋 SecurityError）", () => {
  it("app 照常渲染（不白畫面），費用退記憶體儲存件、本場照常累計", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = {
      turns: [
        {
          signals: chatSignals,
          reply: "收到，我們接著聊。",
          usageAfter: { totalTokens: 1000, estimatedUSD: 0.05 },
        },
      ],
    };
    // 退路要留紀錄不吞錯（console.warn），但別讓警告刷滿測試輸出——spy 靜音即可。
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    blockLocalStorage();

    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    // 白畫面消失的鐵證：整個殼都在，小燈從預設值起算
    expect(screen.getByTestId("app-shell")).toBeTruthy();
    expect(lamp().getAttribute("aria-label")).toBe("這場已花約 0 美元，上限 10 美元");

    // 費用「只記本次」：跑一輪腳本輪，記憶體帳本照常累計、小燈照常刷新
    typeAndSend("我想做全家記帳 App");
    await waitFor(
      () => expect(lamp().getAttribute("aria-label")).toBe("這場已花約 0.05 美元，上限 10 美元"),
      { timeout: 8000 },
    );
    expect(warnSpy).toHaveBeenCalled(); // 退路有留紀錄，不是靜默吞掉
  }, 30000);
});
