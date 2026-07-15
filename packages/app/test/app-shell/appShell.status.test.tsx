// @vitest-environment jsdom
//
// F1 狀態外化光譜——AppShell 接線整合測試（決策 2026-07-15 status-externalization-spectrum）：
//   1. 預設 hidden：環境句與微儀表零渲染（不改變既有使用者的體驗）。
//   2. ambient 檔：角落一行白話照 core 組句；跑完一輪後照最新三軸換句。
//   3. meter 檔：頂欄三顆小點照三檔實心程度；跑完一輪後跟著更新。
//   4. 設定頁切檔即時生效（onPrefsChange 接線）且寫回 localStorage（持久化）。
// 引擎呼叫走 e2e 縫的腳本 ApiPort（零網路、零金鑰），同 costflow 測試的做法。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppShell } from "../../src/app-shell/AppShell";
import { SETTINGS_COPY } from "../../src/ui/settingsTypes";
import type { CanvasMountComponent } from "../../src/ui";

vi.mock("../../src/key-vault", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/key-vault")>();
  return {
    ...real,
    createDefaultProbe: () => async () => "ok" as const,
    createKeyVault: (opts: import("../../src/key-vault").KeyVaultOptions) =>
      real.createKeyVault({ ...opts, storage: real.createMemoryStorage() }),
  };
});

const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;
const PREFS_KEY = "jarvis.preferences";

function seedPrefs(partial: Record<string, unknown>): void {
  window.localStorage.setItem(PREFS_KEY, JSON.stringify(partial));
}

/** 一輪不產圖的腳本（三軸未達產圖門檻）。 */
function scriptTurn(p: number, u: number, v: number): Record<string, unknown> {
  return {
    signals: {
      phase: "intent_clarify",
      intentCategory: "who_or_pain",
      axisMaturity: { problemAndAudience: p, userFlow: u, businessValue: v },
    },
    reply: "收到，我們接著聊。",
  };
}

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: text } });
  fireEvent.click(screen.getByLabelText("送出"));
}

afterEach(() => {
  cleanup();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("AppShell 狀態外化光譜接線", () => {
  it("預設 hidden：環境句與微儀表都零渲染", async () => {
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() => expect(screen.getByTestId("app-shell")).toBeTruthy());
    expect(screen.queryByTestId("ambient-status")).toBeNull();
    expect(screen.queryByTestId("maturity-meter")).toBeNull();
  });

  it("ambient 檔：開場全零＝一句概括；跑完一輪照最新三軸換句、永無數字", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = { turns: [scriptTurn(0.5, 0.2, 0.1)] };
    seedPrefs({ statusExternalization: "ambient" });
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    const line = await screen.findByTestId("ambient-status");
    expect(line.textContent).toBe("還在摸這是為誰解決什麼痛。");

    typeAndSend("我想做全家記帳 App");
    await waitFor(
      () =>
        expect(screen.getByTestId("ambient-status").textContent).toBe(
          "誰會用開始有輪廓了，為什麼值得做還沒著墨。",
        ),
      { timeout: 8000 },
    );
    expect(screen.getByTestId("ambient-status").textContent).not.toMatch(/[0-9０-９%％]/);
  }, 30000);

  it("meter 檔：三顆小點照三檔實心程度，跑完一輪跟著更新", async () => {
    window.history.replaceState({}, "", "/?e2e=1");
    window.__jarvisE2E = { turns: [scriptTurn(0.5, 0.2, 0.8)] };
    seedPrefs({ statusExternalization: "meter" });
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);

    const meter = await screen.findByTestId("maturity-meter");
    // 開場全零：三顆都空心；沒有質詰 → 不熄燈
    expect(meter.querySelectorAll('[data-fill="hollow"]')).toHaveLength(3);
    expect(meter.getAttribute("data-quiet")).toBe("false");

    typeAndSend("我想做全家記帳 App");
    await waitFor(
      () =>
        expect(
          screen
            .getByTestId("maturity-meter")
            .querySelector('[data-axis="businessValue"]')
            ?.getAttribute("data-fill"),
        ).toBe("full"),
      { timeout: 8000 },
    );
    const after = screen.getByTestId("maturity-meter");
    expect(after.querySelector('[data-axis="problemAndAudience"]')?.getAttribute("data-fill")).toBe("half");
    expect(after.querySelector('[data-axis="userFlow"]')?.getAttribute("data-fill")).toBe("hollow");
  }, 30000);

  it("設定頁切檔即時生效（hidden→ambient）且寫回 localStorage", async () => {
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() => expect(screen.getByTestId("app-shell")).toBeTruthy());
    expect(screen.queryByTestId("ambient-status")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    fireEvent.change(screen.getByLabelText(SETTINGS_COPY.statusExternalization), {
      target: { value: "ambient" },
    });

    await waitFor(() => expect(screen.getByTestId("ambient-status")).toBeTruthy());
    await waitFor(() => {
      const raw = window.localStorage.getItem(PREFS_KEY);
      expect(raw).not.toBeNull();
      expect(JSON.parse(raw as string).statusExternalization).toBe("ambient");
    });
  });
});
