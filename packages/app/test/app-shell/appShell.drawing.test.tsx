// @vitest-environment jsdom
//
// AppShell 分批上畫整合測試：腳本起草（e2e 縫的預錄 ApiPort）→ 引擎經 scenePort 把
// DrawingJob 交給 AppShell 呈現者 → drawing prop 流進 CanvasHost（畫圖藥丸出現）→
// 假時鐘逐拍推批 → 人動筆中斷 → resolver 回 interrupted（帶進度）→ 讓路提示出現、
// 引擎回覆帶「畫到第幾段」的中斷句、回合正常收尾、場景停在合法前綴。
// 畫布掛載件與節奏器時鐘經 canvasOverrides 注入（jsdom 不真渲染 Excalidraw、不真等毫秒）；
// SceneBridge 綁到一個記錄型假控制柄，觀察每一拍的場景。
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
  // jsdom 沒有 canvas 實作：@excalidraw/excalidraw 模組頂層會探測 2d context 的
  // 'filter' 屬性——給一個最小樁（與 scene-bridge/domStub 同款，套在 jsdom 真建構子上）。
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
  // 轉換器在呼叫期會摸 FontFace 與 document.fonts（量字寬）——jsdom 沒有，補最小樁。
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
  // e2e 縫的啟用條件之一：網址帶 ?e2e=1（另一半是 window.__jarvisE2E，逐測試注入）。
  window.history.replaceState({}, "", "/?e2e=1");
});

afterEach(() => {
  cleanup();
  unbindSceneBridge();
  delete window.__jarvisE2E;
  delete window.__jarvisTest;
});

/** 不交回控制柄的假掛載件：SceneBridge 綁定由測試自己做（綁到記錄型假控制柄）。 */
const PlainMount: CanvasMountComponent = () => <div data-testid="stub-canvas" />;

function recordingApi() {
  let elements: ExcalidrawElementLike[] = [];
  const updates: ExcalidrawElementLike[][] = [];
  const api: ExcalidrawApiLike = {
    getSceneElements: () => elements,
    updateScene: (scene) => {
      elements = [...scene.elements];
      updates.push(elements);
    },
    getAppState: () => ({}),
    getFiles: () => ({}),
  };
  return { api, updates, current: () => elements };
}

/** 三軸達標＋路由到 journey 的訊號（與 e2e helpers 的 drawSignals 同款）。 */
const drawSignals = {
  phase: "intent_clarify",
  intentCategory: "user_flow",
  axisMaturity: { problemAndAudience: 0.8, userFlow: 0.8, businessValue: 0.75 },
};

/** journey skeleton 草稿：四個節點＋一條箭頭 → 4 個節點批＋1 個箭頭批＝共 5 批。 */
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

describe("AppShell 分批上畫 × 人動筆讓路（整合）", () => {
  it("腳本起草 → 藥丸與逐拍上畫 → 動筆中斷 → 讓路提示＋中斷句，回合收尾、場景停在前綴", async () => {
    window.__jarvisE2E = {
      turns: [{ signals: drawSignals, reply: "好，我畫一張使用者旅程圖。", draft: journeyDraft }],
    };
    const fake = createFakeClock();
    const { api, current } = recordingApi();
    bindSceneBridgeForTest(api, {
      convert: realConvert,
      exportToSvg: async () => ({ outerHTML: "<svg/>" }) as unknown as SVGSVGElement,
      exportToBlob: async () => new Blob([""], { type: "image/png" }),
      parseMermaid: async () => ({ elements: [] }),
    });

    render(<AppShell canvasOverrides={{ mount: PlainMount, clock: fake.clock }} />);

    fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: "幫我畫使用者旅程" } });
    fireEvent.click(screen.getByLabelText("送出"));

    // drawing prop 流進 CanvasHost：畫圖藥丸出現，第一批（框＋它的字）已上畫
    await waitFor(() => expect(screen.getByText(/jarvis 畫圖中/)).toBeTruthy(), { timeout: 8000 });
    expect(current().length).toBe(2);

    // 假時鐘推一拍：第二批上畫
    act(() => fake.tick());
    expect(current().length).toBe(4);

    // 人動筆（筆落墨）：節奏器停、resolver 回 interrupted（畫到第 2 段／共 5 段）
    act(() => dispatchPointerDown(screen.getByTestId("canvas-host-surface"), "pen"));

    // 讓路提示（既有文案原樣）
    await waitFor(() => expect(screen.getByText("你動筆了，jarvis 先停手。")).toBeTruthy(), {
      timeout: 8000,
    });
    // 引擎等到 interrupted 後照樣落盤並回覆中斷句（進度如實），回合正常收尾
    await waitFor(
      () => {
        const texts = screen
          .getAllByTestId("chat-message")
          .map((el) => el.textContent ?? "");
        expect(
          texts.some((t) => t.includes("你動筆了，我先停手——這張圖畫到第 2 段（共 5 段），畫上的都算數；想讓我接著畫就說一聲。")),
        ).toBe(true);
      },
      { timeout: 8000 },
    );

    // 場景停在合法前綴（兩批、四個元素），藥丸收起，之後不再有新批
    expect(current().length).toBe(4);
    expect(screen.queryByText(/jarvis 畫圖中/)).toBeNull();
    act(() => fake.tick());
    expect(current().length).toBe(4);
  }, 30000);

  it("不中斷：假時鐘推完全部批次，回覆走正常交付句、藥丸收起", async () => {
    window.__jarvisE2E = {
      turns: [{ signals: drawSignals, reply: "好，我畫一張使用者旅程圖。", draft: journeyDraft }],
    };
    const fake = createFakeClock();
    const { api, current } = recordingApi();
    bindSceneBridgeForTest(api, {
      convert: realConvert,
      exportToSvg: async () => ({ outerHTML: "<svg/>" }) as unknown as SVGSVGElement,
      exportToBlob: async () => new Blob([""], { type: "image/png" }),
      parseMermaid: async () => ({ elements: [] }),
    });

    render(<AppShell canvasOverrides={{ mount: PlainMount, clock: fake.clock }} />);
    fireEvent.change(screen.getByLabelText("輸入想法"), { target: { value: "幫我畫使用者旅程" } });
    fireEvent.click(screen.getByLabelText("送出"));

    await waitFor(() => expect(screen.getByText(/jarvis 畫圖中/)).toBeTruthy(), { timeout: 8000 });
    // 推完剩下四批（4 節點批＋1 箭頭批，第一批已在 start 時上畫）
    for (let i = 0; i < 4; i += 1) act(() => fake.tick());
    // 4 個節點批各 2 元素＋箭頭批 1 元素
    expect(current().length).toBe(9);
    expect(screen.queryByText(/jarvis 畫圖中/)).toBeNull();

    await waitFor(
      () => {
        const texts = screen.getAllByTestId("chat-message").map((el) => el.textContent ?? "");
        expect(texts.some((t) => t.includes("好，我畫一張使用者旅程圖。"))).toBe(true);
        expect(texts.some((t) => t.includes("你動筆了"))).toBe(false);
      },
      { timeout: 8000 },
    );
  }, 30000);
});
