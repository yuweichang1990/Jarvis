// @vitest-environment jsdom
//
// F1 狀態外化光譜——ui 層單元測試（決策 2026-07-15 status-externalization-spectrum）：
//   1. AmbientStatusLine：白話環境句照 core 純函式渲染、狀態變了輕輕換句（透明度過渡）、
//      不可點擊（pointerEvents none、不是按鈕）、永無數字。
//   2. MaturityMeter：三顆小點按三檔實心程度（空心／半實／實心）、hover 提示是白話句、
//      質詰進行中熄燈（淡出＋讓出無障礙樹）、輪後恢復——安靜駕駛艙規則。
//   3. statusQuiet：熄燈判定的決定性純函式。
//   4. SettingsPreferences：三檔選單存回（走注入儲存介面）＋即時通知。
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  AmbientStatusLine,
  MaturityMeter,
  statusQuiet,
} from "../../src/ui/StatusExternalization";
import { SettingsPreferences } from "../../src/ui/SettingsPreferences";
import {
  DEFAULT_PREFERENCES,
  SETTINGS_COPY,
  type Preferences,
  type PreferencesStore,
} from "../../src/ui/settingsTypes";
import type { AxisMaturity } from "jarvis-core/src/ambientStatus";

afterEach(cleanup);

function axes(p: number, u: number, v: number): AxisMaturity {
  return { problemAndAudience: p, userFlow: u, businessValue: v };
}

describe("AmbientStatusLine 白話環境句", () => {
  it("照 core 組句規則渲染（全零＝一句概括），永無數字", () => {
    render(<AmbientStatusLine axisMaturity={axes(0, 0, 0)} phase="intent_open" />);
    const line = screen.getByTestId("ambient-status");
    expect(line.textContent).toBe("還在摸這是為誰解決什麼痛。");
    expect(line.textContent).not.toMatch(/[0-9０-９%％]/);
  });

  it("不可點擊、不搶焦點：pointerEvents none，且不是按鈕或連結", () => {
    render(<AmbientStatusLine axisMaturity={axes(0, 0, 0)} phase="intent_open" />);
    const line = screen.getByTestId("ambient-status");
    expect(line.style.pointerEvents).toBe("none");
    expect(line.tagName).not.toBe("BUTTON");
    expect(line.querySelector("button, a")).toBeNull();
  });

  it("狀態變了輕輕換句：先淡出、換句後回來（透明度過渡）", async () => {
    const { rerender } = render(
      <AmbientStatusLine axisMaturity={axes(0, 0, 0)} phase="intent_open" />,
    );
    rerender(<AmbientStatusLine axisMaturity={axes(0.5, 0.2, 0.1)} phase="intent_clarify" />);
    // 換句期間先淡出（opacity 0），句子還是舊的——不跳動
    expect(screen.getByTestId("ambient-status").style.opacity).toBe("0");
    await waitFor(() =>
      expect(screen.getByTestId("ambient-status").textContent).toBe(
        "誰會用開始有輪廓了，為什麼值得做還沒著墨。",
      ),
    );
    expect(screen.getByTestId("ambient-status").style.opacity).toBe("1");
  });
});

describe("MaturityMeter 微儀表（頂欄三顆小點）", () => {
  it("三軸各一顆，實心程度照三檔：空心（起步）／半實（成形中）／實心（大致清楚）", () => {
    render(<MaturityMeter axisMaturity={axes(0.5, 0.2, 0.8)} quiet={false} />);
    const meter = screen.getByTestId("maturity-meter");
    const dots = meter.querySelectorAll("[data-axis]");
    expect(dots).toHaveLength(3);
    expect(meter.querySelector('[data-axis="problemAndAudience"]')?.getAttribute("data-fill")).toBe("half");
    expect(meter.querySelector('[data-axis="userFlow"]')?.getAttribute("data-fill")).toBe("hollow");
    expect(meter.querySelector('[data-axis="businessValue"]')?.getAttribute("data-fill")).toBe("full");
  });

  it("hover 提示是該軸的白話句（軸名＋話術），沒有任何數字", () => {
    render(<MaturityMeter axisMaturity={axes(0.5, 0.2, 0.8)} quiet={false} />);
    const dot = screen
      .getByTestId("maturity-meter")
      .querySelector('[data-axis="problemAndAudience"]');
    expect(dot?.getAttribute("title")).toBe("問題與對象：誰會用開始有輪廓了");
    expect(dot?.getAttribute("title")).not.toMatch(/[0-9０-９%％]/);
    expect(
      screen.getByTestId("maturity-meter").querySelector('[data-axis="userFlow"]')?.getAttribute("title"),
    ).toBe("使用者流程：還沒聊到他們會怎麼走一遍");
  });

  it("質詰進行中熄燈：淡出（opacity 0）、讓出無障礙樹；輪後恢復", () => {
    const { rerender } = render(<MaturityMeter axisMaturity={axes(0, 0, 0)} quiet={true} />);
    const meter = screen.getByTestId("maturity-meter");
    expect(meter.getAttribute("data-quiet")).toBe("true");
    expect(meter.style.opacity).toBe("0");
    expect(meter.getAttribute("aria-hidden")).toBe("true");

    rerender(<MaturityMeter axisMaturity={axes(0, 0, 0)} quiet={false} />);
    expect(meter.getAttribute("data-quiet")).toBe("false");
    expect(meter.style.opacity).toBe("1");
    expect(meter.getAttribute("aria-hidden")).toBe("false");
  });

  it("永不外露數字：儀表整棵 DOM 沒有任何數字文字", () => {
    const { container } = render(
      <MaturityMeter axisMaturity={axes(0.33, 0.66, 0.99)} quiet={false} />,
    );
    expect(container.textContent).not.toMatch(/[0-9０-９%％]/);
  });
});

describe("statusQuiet 熄燈判定（決定性純函式）", () => {
  it("沒有質詰紀錄 → 不熄燈", () => {
    expect(statusQuiet(undefined)).toBe(false);
    expect(statusQuiet([])).toBe(false);
  });

  it("有未回應的質詰（open challenge）→ 熄燈", () => {
    expect(statusQuiet([{ answered: false }])).toBe(true);
    expect(statusQuiet([{ answered: true }, { answered: false }])).toBe(true);
  });

  it("質詰都回應完了 → 恢復", () => {
    expect(statusQuiet([{ answered: true }, { answered: true }])).toBe(false);
  });
});

describe("SettingsPreferences 三檔選單（statusExternalization）", () => {
  function makeStore(initial: Partial<Preferences> | null = null): {
    store: PreferencesStore;
    saved: Preferences[];
  } {
    const saved: Preferences[] = [];
    return {
      store: {
        load: async () => initial,
        save: async (prefs) => {
          saved.push(prefs);
        },
      },
      saved,
    };
  }

  it("預設是 hidden（不顯示），選單值照預設", async () => {
    const { store } = makeStore();
    render(<SettingsPreferences store={store} />);
    const select = screen.getByLabelText(SETTINGS_COPY.statusExternalization) as HTMLSelectElement;
    expect(select.value).toBe("hidden");
    expect(DEFAULT_PREFERENCES.statusExternalization).toBe("hidden");
  });

  it("切到 ambient → 存回新物件（含 statusExternalization）並即時通知", async () => {
    const { store, saved } = makeStore();
    const onPrefsChange = vi.fn();
    render(<SettingsPreferences store={store} onPrefsChange={onPrefsChange} />);
    fireEvent.change(screen.getByLabelText(SETTINGS_COPY.statusExternalization), {
      target: { value: "ambient" },
    });
    await waitFor(() => expect(saved.at(-1)?.statusExternalization).toBe("ambient"));
    expect(onPrefsChange).toHaveBeenCalledWith(
      expect.objectContaining({ statusExternalization: "ambient" }),
    );
  });

  it("已存 meter → 載入後選單顯示 meter（持久化讀回）", async () => {
    const { store } = makeStore({ statusExternalization: "meter" });
    render(<SettingsPreferences store={store} />);
    await waitFor(() =>
      expect(
        (screen.getByLabelText(SETTINGS_COPY.statusExternalization) as HTMLSelectElement).value,
      ).toBe("meter"),
    );
  });
});
