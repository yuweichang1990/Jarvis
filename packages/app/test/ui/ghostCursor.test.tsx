// @vitest-environment jsdom
//
// F2b 幽靈游標元件單元測試。GhostCursor 只拿「換算好的畫面座標」渲染 overlay div
//（座標換算住在 scene-bridge，這裡注入假換算函式）；線段手勢分兩拍：先跳到起點
//（不滑行），下一拍滑到終點（CSS transition 負責視覺滑行，拍子由注入時鐘驅動）。
// toScreen 回 null（畫布未綁定、視窗狀態不可用）→ 整顆游標不渲染（fail-closed 不畫亂數座標）。
import { afterEach, describe, it, expect } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { GhostCursor, activeCursorGesture } from "../../src/ui/GhostCursor";
import type { CursorGesture } from "../../src/scene-bridge/types";
import type { DrawBatch } from "../../src/ui/canvasHostTypes";
import { createFakeClock } from "./fakeClock";

afterEach(cleanup);

const doubling = (p: { x: number; y: number }) => ({ x: p.x * 2, y: p.y * 2 });

const point = (x: number, y: number): CursorGesture => ({ kind: "point", from: { x, y }, to: { x, y } });

describe("GhostCursor — 點手勢", () => {
  it("渲染在 toScreen 換算後的位置，帶滑行 transition", () => {
    render(<GhostCursor gesture={point(10, 20)} toScreen={doubling} travelMs={180} />);
    const el = screen.getByTestId("ghost-cursor");
    expect(el.style.left).toBe("20px");
    expect(el.style.top).toBe("40px");
    expect(el.style.transition).toContain("180ms");
  });

  it("toScreen 回 null：整顆游標不渲染", () => {
    render(<GhostCursor gesture={point(1, 2)} toScreen={() => null} travelMs={180} />);
    expect(screen.queryByTestId("ghost-cursor")).toBeNull();
  });
});

describe("GhostCursor — 線段手勢（連線時從起點滑到終點）", () => {
  const segment: CursorGesture = { kind: "segment", from: { x: 10, y: 20 }, to: { x: 50, y: 60 } };

  it("先跳到起點（不滑行），時鐘一拍後滑到終點（帶 transition）", () => {
    const fake = createFakeClock();
    render(<GhostCursor gesture={segment} toScreen={doubling} clock={fake.clock} travelMs={180} />);
    const el = screen.getByTestId("ghost-cursor");
    // 第一拍：在起點、transition 關閉（跳過去，不是滑過去）
    expect(el.style.left).toBe("20px");
    expect(el.style.top).toBe("40px");
    expect(el.style.transition).toBe("none");
    // 第二拍：滑到終點
    act(() => fake.tick());
    expect(el.style.left).toBe("100px");
    expect(el.style.top).toBe("120px");
    expect(el.style.transition).toContain("180ms");
  });

  it("卸載時清掉待觸發的滑行拍（不留孤兒計時器）", () => {
    const fake = createFakeClock();
    const { unmount } = render(
      <GhostCursor gesture={segment} toScreen={doubling} clock={fake.clock} travelMs={180} />,
    );
    expect(fake.pending()).toBe(1);
    unmount();
    expect(fake.pending()).toBe(0);
  });
});

describe("activeCursorGesture — 下一拍的游標目標（純函式）", () => {
  const c = (x: number): CursorGesture => point(x, 0);
  const batch = (cursor?: CursorGesture): DrawBatch => ({ label: "b", ...(cursor !== undefined ? { cursor } : {}) });

  it("下一拍那批帶手勢：就用它（游標先到位、元素再登場）", () => {
    const batches = [batch(c(1)), batch(c(2)), batch(c(3))];
    expect(activeCursorGesture(batches, 1)).toEqual(c(2));
  });

  it("下一拍沒帶手勢（淡出／落定幀）：沿用最近一個已亮相批次的手勢（游標停在原地）", () => {
    const batches = [batch(c(1)), batch(), batch()];
    expect(activeCursorGesture(batches, 2)).toEqual(c(1));
  });

  it("開場還沒有任何手勢（前導淡出幀）：往前找第一個手勢當落點", () => {
    const batches = [batch(), batch(), batch(c(9))];
    expect(activeCursorGesture(batches, 0)).toEqual(c(9));
  });

  it("整份批次都沒手勢：回 null（不出游標）", () => {
    expect(activeCursorGesture([batch(), batch()], 0)).toBeNull();
    expect(activeCursorGesture([], 0)).toBeNull();
  });
});
