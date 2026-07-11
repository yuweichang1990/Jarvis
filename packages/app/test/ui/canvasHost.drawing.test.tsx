// @vitest-environment jsdom
//
// T-22 CanvasHost 上畫節奏、狀態藥丸、「人動筆 AI 停筆」中斷訊號測試。
// 驗收：分批依節奏器逐拍上畫且顯示「jarvis 畫圖中」藥丸；人一動筆（或按藥丸「停」）發出
// onHumanInterrupt 中斷訊號、帶進度（已上畫批數／總批數）、且讓剩餘批次停止上畫。
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CanvasHost, type DrawingJob } from "../../src/ui/CanvasHost";
import { createFakeClock } from "./fakeClock";
import { dispatchPointerDown, makeStubMount } from "./canvasHostHarness";

afterEach(cleanup);

function jobOf(count: number, paintBatch: DrawingJob["paintBatch"]): DrawingJob {
  return { batches: Array.from({ length: count }, (_, i) => ({ label: `批${i}` })), paintBatch };
}

describe("CanvasHost 綁定與 pen-only 接線", () => {
  it("掛載後把 excalidrawAPI 控制柄交給 bindApi", () => {
    const bindApi = vi.fn();
    const { StubMount } = makeStubMount();
    render(<CanvasHost mount={StubMount} bindApi={bindApi} />);
    expect(bindApi).toHaveBeenCalledTimes(1);
    expect(bindApi.mock.calls[0][0]).toBeTruthy();
  });

  it("預設方案 a：內建 penMode 開；關閉 pen-only 時 penMode 關", () => {
    const builtin = makeStubMount();
    render(<CanvasHost mount={builtin.StubMount} bindApi={vi.fn()} />);
    expect(builtin.penModeSeen.at(-1)).toBe(true);

    const off = makeStubMount();
    render(
      <CanvasHost mount={off.StubMount} bindApi={vi.fn()} penOnly={{ enabled: false, approach: "builtin" }} />,
    );
    expect(off.penModeSeen.at(-1)).toBe(false);

    const host = makeStubMount();
    render(
      <CanvasHost mount={host.StubMount} bindApi={vi.fn()} penOnly={{ enabled: true, approach: "host" }} />,
    );
    expect(host.penModeSeen.at(-1)).toBe(false); // 方案 b 走宿主攔截，不開內建 penMode
  });
});

describe("CanvasHost 上畫節奏與藥丸", () => {
  it("依節奏器逐拍分批上畫；上畫期間顯示「jarvis 畫圖中」藥丸，畫完收起", () => {
    const paint = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost mount={StubMount} bindApi={vi.fn()} clock={fake.clock} drawing={jobOf(2, paint)} />,
    );

    // 第一批立即上畫，藥丸出現
    expect(paint).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeTruthy();
    expect(screen.getByRole("status").textContent ?? "").toContain("jarvis 畫圖中");

    act(() => fake.tick()); // 第二批（畫完）
    expect(paint).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("status")).toBeNull(); // 畫完收起藥丸
  });
});

describe("CanvasHost 「人動筆 AI 停筆」中斷訊號", () => {
  it("人動筆（筆落墨）中斷：停止剩餘批次、發出中斷訊號並帶進度", () => {
    const paint = vi.fn();
    const onHumanInterrupt = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        drawing={jobOf(4, paint)}
        onHumanInterrupt={onHumanInterrupt}
      />,
    );

    expect(paint).toHaveBeenCalledTimes(1); // 批0
    act(() => fake.tick()); // 批1
    act(() => fake.tick()); // 批2 → 已上畫 3 批

    const surface = screen.getByTestId("canvas-host-surface");
    act(() => dispatchPointerDown(surface, "pen"));

    expect(onHumanInterrupt).toHaveBeenCalledTimes(1);
    expect(onHumanInterrupt).toHaveBeenCalledWith({
      reason: "pen-down",
      drawnBatches: 3,
      totalBatches: 4,
    });

    // 中斷後剩餘批次停止：再推進時鐘也不再上畫，藥丸收起
    act(() => fake.tick());
    expect(paint).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("按藥丸「停」也中斷，reason 為 stop-button 並帶進度", () => {
    const paint = vi.fn();
    const onHumanInterrupt = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        drawing={jobOf(3, paint)}
        onHumanInterrupt={onHumanInterrupt}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "停止畫圖" }));
    expect(onHumanInterrupt).toHaveBeenCalledWith({
      reason: "stop-button",
      drawnBatches: 1,
      totalBatches: 3,
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("pen-only 開啟時手指落墨不算人動筆（不中斷）；pen-only 關閉時手指落墨會中斷", () => {
    function drawingHost(enabled: boolean) {
      const paint = vi.fn();
      const onHumanInterrupt = vi.fn();
      const fake = createFakeClock();
      const { StubMount } = makeStubMount();
      render(
        <CanvasHost
          mount={StubMount}
          bindApi={vi.fn()}
          clock={fake.clock}
          penOnly={{ enabled, approach: "builtin" }}
          drawing={jobOf(4, paint)}
          onHumanInterrupt={onHumanInterrupt}
        />,
      );
      return { onHumanInterrupt };
    }

    const on = drawingHost(true);
    act(() => dispatchPointerDown(screen.getAllByTestId("canvas-host-surface").at(-1)!, "touch"));
    expect(on.onHumanInterrupt).not.toHaveBeenCalled();

    cleanup();

    const off = drawingHost(false);
    act(() => dispatchPointerDown(screen.getAllByTestId("canvas-host-surface").at(-1)!, "touch"));
    expect(off.onHumanInterrupt).toHaveBeenCalledTimes(1);
  });

  it("L4：滑鼠落墨（桌機）會中斷", () => {
    const onHumanInterrupt = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        drawing={jobOf(4, vi.fn())}
        onHumanInterrupt={onHumanInterrupt}
      />,
    );
    act(() => dispatchPointerDown(screen.getByTestId("canvas-host-surface"), "mouse"));
    expect(onHumanInterrupt).toHaveBeenCalledTimes(1);
    expect(onHumanInterrupt.mock.calls[0][0].reason).toBe("pen-down");
  });

  it("M1：方案 b（宿主攔截）下——被攔的手指不誤觸中斷、筆仍正確中斷（兩案 capture 監聽順序無關）", () => {
    const onHumanInterrupt = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        penOnly={{ enabled: true, approach: "host" }}
        drawing={jobOf(4, vi.fn())}
        onHumanInterrupt={onHumanInterrupt}
      />,
    );
    const surface = screen.getByTestId("canvas-host-surface");
    act(() => dispatchPointerDown(surface, "touch")); // 會被宿主攔截、且非落墨
    expect(onHumanInterrupt).not.toHaveBeenCalled();
    act(() => dispatchPointerDown(surface, "pen")); // 筆落墨仍中斷
    expect(onHumanInterrupt).toHaveBeenCalledTimes(1);
    expect(onHumanInterrupt.mock.calls[0][0].reason).toBe("pen-down");
  });

  it("M3：卸載後對 surface 派發 pointerdown，舊 onHumanInterrupt 不再被呼叫", () => {
    const onHumanInterrupt = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    const { unmount } = render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        drawing={jobOf(4, vi.fn())}
        onHumanInterrupt={onHumanInterrupt}
      />,
    );
    const surface = screen.getByTestId("canvas-host-surface");
    unmount();
    act(() => dispatchPointerDown(surface, "pen"));
    expect(onHumanInterrupt).not.toHaveBeenCalled();
  });

  it("M4：某批 paintBatch 拋錯 → 停排程、藥丸收起、onHumanInterrupt 帶 reason:error 與原錯誤和進度", () => {
    const boom = new Error("paint boom");
    const paint = vi.fn((_batch: unknown, i: number) => {
      if (i === 1) throw boom;
    });
    const onHumanInterrupt = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        drawing={jobOf(4, paint)}
        onHumanInterrupt={onHumanInterrupt}
      />,
    );
    expect(paint).toHaveBeenCalledTimes(1); // 批 0
    act(() => fake.tick()); // 批 1 拋錯

    expect(onHumanInterrupt).toHaveBeenCalledTimes(1);
    const arg = onHumanInterrupt.mock.calls[0][0];
    expect(arg.reason).toBe("error");
    expect(arg.error).toBe(boom);
    expect(arg.drawnBatches).toBe(1);
    expect(arg.totalBatches).toBe(4);
    expect(screen.queryByRole("status")).toBeNull(); // 藥丸收起、不無聲卡住

    act(() => fake.tick());
    expect(paint).toHaveBeenCalledTimes(2); // 不再往下畫
  });

  it("M5：reducedMotion 時分批動畫改一次到位——所有批同步上畫、不用計時器", () => {
    const paint = vi.fn();
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost mount={StubMount} bindApi={vi.fn()} clock={fake.clock} reducedMotion drawing={jobOf(3, paint)} />,
    );
    expect(paint).toHaveBeenCalledTimes(3); // 一次到位
    expect(fake.pending()).toBe(0);
    expect(fake.calls.length).toBe(0);
    expect(screen.queryByRole("status")).toBeNull(); // 瞬間畫完，藥丸不停留
  });
});
