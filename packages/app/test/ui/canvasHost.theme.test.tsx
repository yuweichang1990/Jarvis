// @vitest-environment jsdom
//
// CanvasHost 佈景主題轉交與慣用手鏡像測試（決策 2026-07-12 revoke-theme-exemption）：
// uiTheme 原樣轉交畫布掛載件（真件在 scene-bridge 把它接到 Excalidraw 的 theme 屬性）；
// 左手（握筆手）時「？」鈕與畫圖藥丸整層鏡像、兩顆不同側不互撞。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { CanvasHost, type DrawingJob } from "../../src/ui/CanvasHost";
import { createFakeClock } from "./fakeClock";
import { makeStubMount } from "./canvasHostHarness";

afterEach(cleanup);

function jobOf(count: number): DrawingJob {
  return { batches: Array.from({ length: count }, (_, i) => ({ label: `批${i}` })), paintBatch: vi.fn() };
}

describe("CanvasHost 佈景主題轉交", () => {
  it("uiTheme='dark' 原樣轉交掛載件", () => {
    const { StubMount, uiThemeSeen } = makeStubMount();
    render(<CanvasHost mount={StubMount} bindApi={vi.fn()} uiTheme="dark" />);
    expect(uiThemeSeen.at(-1)).toBe("dark");
  });

  it("未給 uiTheme → 轉交 undefined（掛載件走淺色預設）", () => {
    const { StubMount, uiThemeSeen } = makeStubMount();
    render(<CanvasHost mount={StubMount} bindApi={vi.fn()} />);
    expect(uiThemeSeen.at(-1)).toBeUndefined();
  });
});

describe("CanvasHost 慣用手鏡像（純版面）", () => {
  it("預設右手：「？」鈕在右上", () => {
    const { StubMount } = makeStubMount();
    render(<CanvasHost mount={StubMount} bindApi={vi.fn()} />);
    const help = screen.getByRole("button", { name: "操作小抄" });
    expect(help.style.right).toBe("12px");
    expect(help.style.left).toBe("");
  });

  it("左手：「？」鈕鏡像到左上、畫圖藥丸鏡像到右上（兩顆不同側不互撞）", () => {
    const fake = createFakeClock();
    const { StubMount } = makeStubMount();
    render(
      <CanvasHost
        mount={StubMount}
        bindApi={vi.fn()}
        clock={fake.clock}
        drawing={jobOf(3)}
        handedness="left"
      />,
    );
    const help = screen.getByRole("button", { name: "操作小抄" });
    expect(help.style.left).toBe("12px");
    expect(help.style.right).toBe("auto");

    const pill = screen.getByRole("status");
    expect(pill.style.right).toBe("12px");
    expect(pill.style.left).toBe("auto");
  });
});
