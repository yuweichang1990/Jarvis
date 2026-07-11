// @vitest-environment jsdom
//
// T-24 全域小件測試：斷線橫幅兩級（e2e 翻譯表第 8 條）與空狀態零請求（e2e 翻譯表第 9 條）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ConnectionBanner } from "../../src/ui/ConnectionBanner";
import { EmptyState } from "../../src/ui/EmptyState";
import { useConnectionStatus, type ConnectionEnv } from "../../src/ui/useConnectionStatus";
import { BANNER_COPY, EMPTY_STATE_COPY } from "../../src/ui/globalUiTypes";

afterEach(cleanup);

/** 以元件外殼呼叫 hook 並把狀態餵給橫幅，讓測試能在合法的 render 週期內驗證。 */
function Harness({ env }: { env: ConnectionEnv }): JSX.Element {
  return <ConnectionBanner status={useConnectionStatus(env)} />;
}

describe("ConnectionBanner 斷線橫幅兩級（e2e 第 8 條）", () => {
  it("online：不出現任何橫幅", () => {
    render(<ConnectionBanner status="online" />);
    expect(screen.queryByTestId("connection-banner")).toBeNull();
  });

  it("offline：第一級常駐橫幅，逐字白話提示", () => {
    render(<ConnectionBanner status="offline" />);
    const banner = screen.getByTestId("connection-banner");
    expect(banner.getAttribute("data-status")).toBe("offline");
    expect(banner.textContent).toBe(BANNER_COPY.offline);
  });

  it("recovering：第二級過渡提示，與 offline 是不同的一級", () => {
    render(<ConnectionBanner status="recovering" />);
    const banner = screen.getByTestId("connection-banner");
    expect(banner.getAttribute("data-status")).toBe("recovering");
    expect(banner.textContent).toBe(BANNER_COPY.recovering);
  });
});

describe("useConnectionStatus 兩級轉換與恢復自動收（e2e 第 8 條）", () => {
  // 注入環境：把 online/offline 事件與定時器收起來，測試手動觸發，不靠真計時器。
  // 計時器記成一串（含 cancelled 旗標），好驗證抖動時舊計時器有沒有被取消、不殘留。
  function makeEnv(startOnline = true) {
    let handlers: { onOnline: () => void; onOffline: () => void } | null = null;
    const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
    const env: ConnectionEnv = {
      getOnline: () => startOnline,
      subscribe: (h) => {
        handlers = h;
        return () => {};
      },
      setTimer: (fn) => {
        const timer = { fn, cancelled: false };
        timers.push(timer);
        return () => void (timer.cancelled = true);
      },
      recoverMs: 3000,
    };
    return {
      env,
      timers,
      offline: () => act(() => handlers!.onOffline()),
      online: () => act(() => handlers!.onOnline()),
      // 觸發最近一顆尚未取消的計時器（模擬 setTimeout 到點；已取消的不會被真 setTimeout 叫到）。
      fireTimer: () =>
        act(() => {
          const live = [...timers].reverse().find((t) => !t.cancelled);
          if (live) live.fn();
        }),
    };
  }

  it("一開始 online：沒有橫幅；斷線→常駐 offline；恢復→先 recovering、計時器到→自動收成 online", () => {
    const h = makeEnv(true);
    render(<Harness env={h.env} />);
    expect(screen.queryByTestId("connection-banner")).toBeNull();

    h.offline();
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("offline");

    h.online();
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("recovering");

    h.fireTimer(); // 3 秒到，恢復提示自動收
    expect(screen.queryByTestId("connection-banner")).toBeNull();
  });

  it("初始就 offline（getOnline 回 false）：直接顯示常駐橫幅", () => {
    const h = makeEnv(false);
    render(<Harness env={h.env} />);
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("offline");
  });

  it("連線抖動（M1）：recovering 計時器未到就再斷線，舊計時器取消不殘留、重新恢復走新一輪", () => {
    const h = makeEnv(true);
    render(<Harness env={h.env} />);

    h.offline();
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("offline");

    h.online(); // → recovering，排計時器 timers[0]
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("recovering");
    expect(h.timers).toHaveLength(1);

    h.offline(); // 計時器還沒到就再斷線：狀態回 offline，舊計時器必須被取消
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("offline");
    expect(h.timers[0].cancelled).toBe(true); // 不殘留——舊計時器不會晚點把狀態偷翻成 online

    h.online(); // 再恢復 → 新一輪 recovering，排新計時器 timers[1]
    expect(screen.getByTestId("connection-banner").getAttribute("data-status")).toBe("recovering");
    expect(h.timers).toHaveLength(2);

    h.fireTimer(); // 新計時器到點（唯一 live 的是 timers[1]）→ 自動收成 online
    expect(screen.queryByTestId("connection-banner")).toBeNull();
  });
});

describe("EmptyState 空狀態引導零請求（e2e 第 9 條）", () => {
  it("顯示白話提示（沒有卷宗）", () => {
    render(<EmptyState message={EMPTY_STATE_COPY.noDossier} />);
    expect(screen.getByTestId("empty-state").textContent).toContain(EMPTY_STATE_COPY.noDossier);
  });

  it("零請求：渲染空狀態全程不呼叫 fetch（不發任何 API 請求）", () => {
    const fetchSpy = vi.fn();
    const original = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      render(<EmptyState message={EMPTY_STATE_COPY.noScene} />);
      expect(screen.getByTestId("empty-state")).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("可選行動鍵：帶 actionLabel／onAction 才出現，點擊轉呼叫", () => {
    const onAction = vi.fn();
    render(
      <EmptyState message={EMPTY_STATE_COPY.noDossier} actionLabel="回到對話" onAction={onAction} />,
    );
    screen.getByRole("button", { name: "回到對話" }).click();
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
