// @vitest-environment jsdom
//
// D8 AppShell 整合測試：分批上畫被人打斷後，讓路提示旁出現「讓它畫完」動作；
// 按下去 jarvis 把剩下的批次補完（已完成的直接就位、只有沒畫過的批次走節奏），
// 補完後整張圖與未中斷時一樣多元素、不疊影；途中再打斷還能再繼續。
// 腳手架沿用 appShell.drawing.test.tsx：e2e 縫的預錄 ApiPort＋假掛載件＋假時鐘。
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppShell } from "../../src/app-shell/AppShell";
import { bindSceneBridgeForTest, unbindSceneBridge } from "../../src/scene-bridge";
import type { ConvertFn, ExcalidrawApiLike, ExcalidrawElementLike } from "../../src/scene-bridge/types";
import type { CanvasMountComponent } from "../../src/ui";
import { createFakeClock } from "../ui/fakeClock";
import { dispatchPointerDown } from "../ui/canvasHostHarness";

let realConvert: ConvertFn;
beforeAll(async () => {
  // jsdom 沒有 canvas／FontFace：補與 appShell.drawing.test.tsx 同款的最小樁。
  const noop = (): void => undefined;
  HTMLCanvasElement.prototype.getContext = (() => ({
    filter: "",
    canvas: {},
    measureText: () => ({ width: 0 }),
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    clearRect: noop,
    fillRect: noop,
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  (globalThis as Record<string, unknown>).FontFace =
    (globalThis as Record<string, unknown>).FontFace ??
    class {
      load(): Promise<unknown> {
        return Promise.resolve(this);
      }
    };
  if (!("fonts" in document)) {
    Object.defineProperty(document, "fonts", {
      value: { add: noop, load: async () => [], check: () => false },
      configurable: true,
    });
  }
  const m = await import("@excalidraw/excalidraw");
  realConvert = m.convertToExcalidrawElements as unknown as ConvertFn;
  window.history.replaceState({}, "", "/?e2e=1");
});

afterEach(() => {
  cleanup();
  unbindSceneBridge();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
});

const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;

function recordingApi() {
  let elements: ExcalidrawElementLike[] = [];
  const api: ExcalidrawApiLike = {
    getSceneElements: () => elements,
    updateScene: (scene) => {
      elements = [...scene.elements];
    },
    getAppState: () => ({}),
    getFiles: () => ({}),
  };
  return { api, current: () => elements };
}

const drawSignals = {
  phase: "intent_clarify",
  intentCategory: "user_flow",
  axisMaturity: { problemAndAudience: 0.8, userFlow: 0.8, businessValue: 0.75 },
};

/** 4 節點＋1 箭頭 → 5 批；畫完＝4×2＋1＝9 個元素。 */
const journeyDraft = {
  format: "skeleton",
  title: "使用者旅程圖",
  approxNote: "journey 不在原生可轉五型內，skeleton 直出",
  elements: [
    { semanticKey: "journey/開始", type: "rectangle", label: "開始記帳" },
    { semanticKey: "journey/拍發票", type: "rectangle", label: "拍發票" },
    { semanticKey: "journey/自動入帳", type: "rectangle", label: "自動入帳" },
    { semanticKey: "journey/看月報", type: "rectangle", label: "看月報" },
    {
      semanticKey: "journey/edge:開始->拍發票",
      type: "arrow",
      start: { semanticKey: "journey/開始" },
      end: { semanticKey: "journey/拍發票" },
    },
  ],
};

/** 感知成熟度不到門檻的一輪：引擎不進產圖步（純聊天輪）。 */
const chatOnlySignals = {
  phase: "intent_clarify",
  intentCategory: "user_flow",
  axisMaturity: { problemAndAudience: 0.2, userFlow: 0.2, businessValue: 0.2 },
};

/**
 * 單一語意單位的小圖。第二輪對同一張圖走 update 軌：F2c 之後新單位以
 * 「進場（半透明）＋落定」兩幀登場——第一幀隨節奏器 start 立即上畫，
 * 第二幀要推一拍才落定、回合才收尾。
 */
const miniDraft = {
  format: "skeleton",
  title: "配套小圖",
  approxNote: "測試用單一元素骨架",
  elements: [{ semanticKey: "other/準備", type: "rectangle", label: "準備" }],
};

const journeyTurn = { signals: drawSignals, reply: "好，我畫一張使用者旅程圖。", draft: journeyDraft };

function setup(turns: NonNullable<typeof window.__jarvisE2E>["turns"] = [journeyTurn]) {
  window.__jarvisE2E = { turns };
  const fake = createFakeClock();
  const { api, current } = recordingApi();
  bindSceneBridgeForTest(api, {
    convert: realConvert,
    exportToSvg: async () => ({ outerHTML: "<svg/>" }) as unknown as SVGSVGElement,
    exportToBlob: async () => new Blob([""], { type: "image/png" }),
    parseMermaid: async () => ({ elements: [] }),
  });
  render(<AppShell canvasOverrides={{ mount: PlainMount, clock: fake.clock }} />);
  return { fake, current };
}

/** 走到「畫了 2 批（4 元素）被筆打斷」的共同起點。 */
async function drawTwoBatchesThenInterrupt(fake: ReturnType<typeof createFakeClock>) {
  fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: "幫我畫使用者旅程" } });
  fireEvent.click(screen.getByLabelText("送出"));
  await waitFor(() => expect(screen.getByText(/jarvis 畫圖中/)).toBeTruthy(), { timeout: 8000 });
  act(() => fake.tick()); // 第二批
  act(() => dispatchPointerDown(screen.getByTestId("canvas-host-surface"), "pen"));
  await waitFor(() => expect(screen.getByText("你動筆了，jarvis 先停手。")).toBeTruthy(), {
    timeout: 8000,
  });
}

describe("AppShell 中斷後「讓它畫完」（整合）", () => {
  it("中斷 → 提示旁出現「讓它畫完」→ 按下補完：已完成直接就位、剩餘批走節奏、最終 9 元素不疊影", async () => {
    const { fake, current } = setup();
    await drawTwoBatchesThenInterrupt(fake);
    expect(current().length).toBe(4);

    // 「讓它畫完」動作出現在讓路提示旁
    const resumeButton = await screen.findByRole("button", { name: "讓它畫完" });

    fireEvent.click(resumeButton);
    // 已完成的 2 批直接就位＋第 3 批立即上畫（節奏器 start 先畫一批）
    await waitFor(() => expect(current().length).toBe(6), { timeout: 8000 });
    expect(screen.getByText(/jarvis 畫圖中/)).toBeTruthy(); // 補畫期間藥丸照常出現
    act(() => fake.tick()); // 第 4 批
    expect(current().length).toBe(8);
    act(() => fake.tick()); // 第 5 批（箭頭）→ 完成
    expect(current().length).toBe(9);

    // 收尾：藥丸收起、按鈕消失、元素 id 不重複（絕不疊影）
    await waitFor(() => expect(screen.queryByText(/jarvis 畫圖中/)).toBeNull(), { timeout: 8000 });
    await waitFor(
      () => expect(screen.queryByRole("button", { name: "讓它畫完" })).toBeNull(),
      { timeout: 8000 },
    );
    const ids = current().map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  }, 30000);

  it("中斷 → 繼續 → 再中斷 → 再繼續 → 完成：每次都能接著畫，最終仍是完整一張圖", async () => {
    const { fake, current } = setup();
    await drawTwoBatchesThenInterrupt(fake);

    fireEvent.click(await screen.findByRole("button", { name: "讓它畫完" }));
    await waitFor(() => expect(current().length).toBe(6), { timeout: 8000 });

    // 補畫途中又動筆：再次讓路、按鈕再次出現
    act(() => dispatchPointerDown(screen.getByTestId("canvas-host-surface"), "pen"));
    const again = await screen.findByRole("button", { name: "讓它畫完" });
    expect(current().length).toBe(6); // 場景停在已畫的 3 批

    fireEvent.click(again);
    // 已完成 3 批就位＋第 4 批立即上畫
    await waitFor(() => expect(current().length).toBe(8), { timeout: 8000 });
    act(() => fake.tick()); // 第 5 批 → 完成
    expect(current().length).toBe(9);
    await waitFor(
      () => expect(screen.queryByRole("button", { name: "讓它畫完" })).toBeNull(),
      { timeout: 8000 },
    );
    const ids = current().map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  }, 30000);

  it("中斷 → 不繼續：場景維持前綴、按鈕留著但不自動動作（既有行為不變）", async () => {
    const { fake, current } = setup();
    await drawTwoBatchesThenInterrupt(fake);
    expect(current().length).toBe(4);

    // 時間再走也不會自己補畫
    act(() => fake.tick());
    act(() => fake.tick());
    expect(current().length).toBe(4);
    expect(screen.getByRole("button", { name: "讓它畫完" })).toBeTruthy();
  }, 30000);

  it("下一輪畫了新圖：bridge 端續畫狀態當場作廢，續畫入口自動收起，不留誤導按鈕（查證 A3）", async () => {
    const { fake, current } = setup([
      journeyTurn,
      { signals: drawSignals, reply: "補一張小圖。", draft: miniDraft },
    ]);
    await drawTwoBatchesThenInterrupt(fake);
    await screen.findByRole("button", { name: "讓它畫完" });
    // 等第一輪完全收尾（膠囊收起）再送下一句，避免撞上防重送閘
    await waitFor(() => expect(screen.queryByTestId("step-capsule")).toBeNull(), { timeout: 8000 });

    // 下一輪：新計畫一成立（applySkeleton 起跑當下）舊續畫狀態即作廢，
    // 不必等上畫收尾——按鈕的收起不依賴任何 UI 回呼（查證 A3 的重點）
    fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: "補一張小圖" } });
    fireEvent.click(screen.getByLabelText("送出"));
    await waitFor(() => expect(current().length).toBe(6), { timeout: 8000 }); // 旅程前 2 批＋小圖進場幀

    // 作廢即收：按鈕不殘留（舊行為按鈕留著，按了只會得到「想再試就再按一次」的誤導訊息）
    await waitFor(
      () => expect(screen.queryByRole("button", { name: "讓它畫完" })).toBeNull(),
      { timeout: 8000 },
    );
    act(() => fake.tick()); // update 軌第二幀（落定）：讓小圖畫完、回合正常收尾
  }, 30000);

  it("引擎輪進行中按「讓它畫完」：續畫排隊等該輪結束才動畫布，之後照常補完（查證 A2）", async () => {
    const { fake, current } = setup([
      journeyTurn,
      { signals: chatOnlySignals, reply: "先不畫圖，聊聊。", delayMs: 500 },
    ]);
    await drawTwoBatchesThenInterrupt(fake);
    const resumeButton = await screen.findByRole("button", { name: "讓它畫完" });
    await waitFor(() => expect(screen.queryByTestId("step-capsule")).toBeNull(), { timeout: 8000 });

    // 送出下一句（這一輪不產圖、卡在 500ms 人工延遲裡）＝引擎輪進行中
    fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: "先聊聊" } });
    fireEvent.click(screen.getByLabelText("送出"));
    await screen.findByTestId("step-capsule"); // 回合真的在跑
    fireEvent.click(resumeButton);

    // 排隊語意：引擎輪還在跑時續畫一筆都不動畫布（舊行為此刻已並行畫到 6 元素）
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(current().length).toBe(4);

    // 該輪結束後續畫才接手：已完成 2 批就位＋第 3 批立即上畫，再兩拍畫完
    await waitFor(() => expect(current().length).toBe(6), { timeout: 8000 });
    act(() => fake.tick());
    expect(current().length).toBe(8);
    act(() => fake.tick());
    expect(current().length).toBe(9);
    await waitFor(() => expect(screen.getByText("補上了，這張圖畫完了。")).toBeTruthy(), {
      timeout: 8000,
    });
    const ids = current().map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  }, 30000);

  it("排隊期間該輪畫了新圖（作廢續畫）：續畫如實說不用接著畫了，不懸掛、不亂畫（查證 A2＋A3）", async () => {
    const { fake, current } = setup([
      journeyTurn,
      { signals: drawSignals, reply: "補一張小圖。", draft: miniDraft, delayMs: 500 },
    ]);
    await drawTwoBatchesThenInterrupt(fake);
    const resumeButton = await screen.findByRole("button", { name: "讓它畫完" });
    await waitFor(() => expect(screen.queryByTestId("step-capsule")).toBeNull(), { timeout: 8000 });

    fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: "補一張小圖" } });
    fireEvent.click(screen.getByLabelText("送出"));
    await screen.findByTestId("step-capsule");
    fireEvent.click(resumeButton); // 輪還卡在延遲裡：續畫排隊

    // 該輪先畫（新計畫成立即作廢舊續畫）→ 排隊的續畫 fail-closed、話講得誠實。
    // update 軌兩幀：進場幀隨 start 上畫（到 6 元素），推一拍讓落定幀收尾、該輪結束。
    await waitFor(() => expect(current().length).toBe(6), { timeout: 8000 }); // 旅程前 2 批＋小圖進場幀
    act(() => fake.tick());
    await waitFor(
      () =>
        expect(
          screen.getByText("這張圖不用接著畫了——它已經畫完，或已被新的圖取代。"),
        ).toBeTruthy(),
      { timeout: 8000 },
    );
    expect(screen.queryByRole("button", { name: "讓它畫完" })).toBeNull();
    const ids = current().map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  }, 30000);
});
