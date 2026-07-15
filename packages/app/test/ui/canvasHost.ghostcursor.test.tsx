// @vitest-environment jsdom
//
// F2b 幽靈游標 × CanvasHost 整合：AI 上畫時畫布浮出半透明游標，每批元素登場前
// 游標先移到該批位置；人一動筆（既有中斷訊號）游標立刻消失讓位；reduced-motion
// 不出游標、元素一次到位。CanvasHost 只拿注入的 toScreen（預設接 scene-bridge）
// 換算好的畫面座標渲染，測試注入假換算函式。
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { CanvasHost, type DrawingJob } from "../../src/ui/CanvasHost";
import type { CursorGesture } from "../../src/scene-bridge/types";
import { createFakeClock } from "./fakeClock";
import { dispatchPointerDown, makeStubMount } from "./canvasHostHarness";

afterEach(cleanup);

const doubling = (p: { x: number; y: number }) => ({ x: p.x * 2, y: p.y * 2 });

const point = (x: number, y: number): CursorGesture => ({ kind: "point", from: { x, y }, to: { x, y } });

function cursorJob(paint = vi.fn()): DrawingJob {
  return {
    batches: [
      { label: "批0", cursor: point(10, 20) },
      { label: "批1", cursor: point(50, 60) },
      { label: "批2", cursor: point(90, 100) },
    ],
    paintBatch: paint,
  };
}

describe("CanvasHost × 幽靈游標（F2b）", () => {
  it("上畫期間游標浮現在「下一批」的位置，逐拍前進，畫完收起", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost mount={StubMount} bindApi={vi.fn()} clock={fake.clock} toScreen={doubling} drawing={cursorJob()} />,
    );
    // 批0 已立即上畫 → 下一批＝批1（場景 50,60 → 畫面 100,120）
    const cursor = screen.getByTestId("ghost-cursor");
    expect(cursor.style.left).toBe("100px");
    expect(cursor.style.top).toBe("120px");

    act(() => fake.tick()); // 批1 上畫 → 下一批＝批2
    expect(screen.getByTestId("ghost-cursor").style.left).toBe("180px");

    act(() => fake.tick()); // 批2 上畫 → 整張畫完 → 游標收起
    expect(screen.queryByTestId("ghost-cursor")).toBeNull();
  });

  it("線段批成為下一批時：游標先跳到線段起點（transition 關閉）", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    const job: DrawingJob = {
      batches: [
        { label: "節點", cursor: point(10, 20) },
        { label: "連線", cursor: { kind: "segment", from: { x: 30, y: 40 }, to: { x: 70, y: 80 } } },
        { label: "尾批", cursor: point(90, 100) },
      ],
      paintBatch: vi.fn(),
    };
    render(
      <CanvasHost mount={StubMount} bindApi={vi.fn()} clock={fake.clock} toScreen={doubling} drawing={job} />,
    );
    // 批0 已上畫 → 下一批是線段：游標在起點（60,80）、不滑行（跳過去）
    const cursor = screen.getByTestId("ghost-cursor");
    expect(cursor.style.left).toBe("60px");
    expect(cursor.style.top).toBe("80px");
    expect(cursor.style.transition).toBe("none");
  });

  it("人一動筆（筆落墨）：游標立刻消失讓位", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        toScreen={doubling}
        drawing={cursorJob()}
        onHumanInterrupt={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("ghost-cursor")).toBeTruthy();
    act(() => dispatchPointerDown(screen.getByTestId("canvas-host-surface"), "pen"));
    expect(screen.queryByTestId("ghost-cursor")).toBeNull();
  });

  it("reduced-motion：不出游標（元素一次到位）", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    const paint = vi.fn();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        toScreen={doubling}
        reducedMotion
        drawing={cursorJob(paint)}
      />,
    );
    expect(paint).toHaveBeenCalledTimes(3); // 一次到位
    expect(screen.queryByTestId("ghost-cursor")).toBeNull();
  });

  it("批次沒帶手勢（舊形狀的工作）：不出游標、不炸", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        toScreen={doubling}
        drawing={{ batches: [{ label: "a" }, { label: "b" }], paintBatch: vi.fn() }}
      />,
    );
    expect(screen.queryByTestId("ghost-cursor")).toBeNull();
  });

  it("預設 toScreen（scene-bridge 未綁定）：換算不到就不出游標、不炸", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(<CanvasHost mount={StubMount} bindApi={vi.fn()} clock={fake.clock} drawing={cursorJob()} />);
    expect(screen.queryByTestId("ghost-cursor")).toBeNull();
    expect(screen.queryByRole("status")).toBeTruthy(); // 上畫本身照常
  });
});
