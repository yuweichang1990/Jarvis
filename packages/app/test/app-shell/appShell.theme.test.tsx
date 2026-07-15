// @vitest-environment jsdom
//
// AppShell 佈景主題與慣用手接線整合測試（決策 2026-07-12 revoke-theme-exemption）：
//   1. 外觀偏好 dark → <html data-theme="dark">；沒存偏好 → 淺色保底。
//   2. 跟隨系統＋系統偏深（假 matchMedia）→ 深色；系統喜好變化即時跟上。
//   3. 設定頁開著切外觀 → 即時生效（onPrefsChange 接線，不等關頁）。
//   4. 慣用手 left → data-handedness、語音鍵列與輸入列 row-reverse、「？」鈕換左側。
// 金鑰庫換假探測＋記憶體儲存（jsdom 沒有 IndexedDB，也絕不打網路）——同 keyflow 測試。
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

/** 假 matchMedia：深色喜好可控、可發 change 事件（jsdom 沒有內建 matchMedia）。 */
function stubMatchMedia(dark: boolean): { fireChange: (dark: boolean) => void } {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  let matches = dark;
  window.matchMedia = ((query: string) => ({
    get matches() {
      // 只有深色查詢照 matches 回；減少動態等其他查詢一律 false。
      return query.includes("prefers-color-scheme: dark") ? matches : false;
    },
    media: query,
    addEventListener: (_: string, listener: (event: { matches: boolean }) => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) =>
      listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  return {
    fireChange: (nextDark: boolean) => {
      matches = nextDark;
      listeners.forEach((listener) => listener({ matches: nextDark }));
    },
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  // @ts-expect-error 還原 jsdom 原狀（本來就沒有 matchMedia）
  delete window.matchMedia;
});

describe("AppShell 佈景主題接線", () => {
  it("沒存偏好（跟隨系統、無 matchMedia）→ 淺色保底 data-theme=light", async () => {
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
  });

  it("外觀偏好 dark → data-theme=dark", async () => {
    seedPrefs({ appearance: "dark" });
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
  });

  it("跟隨系統＋系統偏深 → 深色；系統喜好變淺 → 即時跟著變淺", async () => {
    const media = stubMatchMedia(true);
    seedPrefs({ appearance: "system" });
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));

    media.fireChange(false); // 系統切回淺色
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
  });

  it("設定頁開著切外觀 → 深色即時生效（不等關頁）", async () => {
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    expect(screen.getByTestId("settings-view")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(SETTINGS_COPY.appearance), {
      target: { value: "dark" },
    });

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
    expect(screen.getByTestId("settings-view")).toBeTruthy(); // 設定頁還開著
  });
});

describe("AppShell 慣用手最小鏡像（純版面）", () => {
  it("預設右手：data-handedness=right、輸入列不反轉", async () => {
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    const shell = screen.getByTestId("app-shell");
    await waitFor(() => expect(shell.getAttribute("data-handedness")).toBe("right"));
    expect(screen.getByTestId("chat-input-row").style.flexDirection).not.toBe("row-reverse");
  });

  it("左手（握筆手）：殼標記翻面、語音列與輸入列反轉、「？」鈕換左側", async () => {
    seedPrefs({ handedness: "left" });
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    const shell = screen.getByTestId("app-shell");
    await waitFor(() => expect(shell.getAttribute("data-handedness")).toBe("left"));

    expect(screen.getByTestId("voice-row").style.flexDirection).toBe("row-reverse");
    expect(screen.getByTestId("chat-input-row").style.flexDirection).toBe("row-reverse");
    const help = screen.getByRole("button", { name: "操作小抄" });
    expect(help.style.left).toBe("12px");
    expect(help.style.right).toBe("auto");
  });

  it("設定頁開著切慣用手 → 鏡像即時生效", async () => {
    render(<AppShell canvasOverrides={{ mount: PlainMount }} />);
    await waitFor(() =>
      expect(screen.getByTestId("app-shell").getAttribute("data-handedness")).toBe("right"),
    );

    fireEvent.click(screen.getByRole("button", { name: "設定" }));
    fireEvent.change(screen.getByLabelText(SETTINGS_COPY.handedness), {
      target: { value: "left" },
    });

    await waitFor(() =>
      expect(screen.getByTestId("app-shell").getAttribute("data-handedness")).toBe("left"),
    );
    expect(screen.getByTestId("chat-input-row").style.flexDirection).toBe("row-reverse");
  });
});
