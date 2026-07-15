// @vitest-environment jsdom
//
// F3b／F3c ChatPanel 熟手快車道測試（決策 2026-07-15 expert-fast-lane）：
//   - 就畫：把輸入框內容連 forceDraw 送出；空輸入也能送（帶一句極短「就畫」意圖）。
//   - 先別畫：初始隱藏，剛交付一張圖後才出現；按下連 parkedPause 送出＋亮逐字回饋句。
//   - 命令面板四條指令經 ChatPanel 落地：就畫／聊到哪了／一次倒給你（只填不送）。
import { afterEach, describe, it, expect } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChatPanel } from "../../src/ui/ChatPanel";
import { CHAT_COPY } from "../../src/ui/chatPanelTypes";
import type { ChatTurnEvent, ChatTurnRequest, ChatTurnRunner } from "../../src/ui/chatPanelTypes";
import { PALETTE_COPY } from "../../src/ui/commandPaletteActions";

afterEach(cleanup);

function textbox(): HTMLTextAreaElement {
  return screen.getByRole("textbox") as HTMLTextAreaElement;
}

/** 記錄每次送出的 request，並依「每輪一份腳本」吐事件（不足時沿用最後一份）。 */
function capturingRunner(scripts: ChatTurnEvent[][]): {
  runner: ChatTurnRunner;
  requests: ChatTurnRequest[];
} {
  const requests: ChatTurnRequest[] = [];
  let call = 0;
  const runner: ChatTurnRunner = async function* (request) {
    const events = scripts[call < scripts.length ? call : scripts.length - 1];
    call += 1;
    requests.push(request);
    for (const event of events) {
      await Promise.resolve();
      yield event;
    }
  };
  return { runner, requests };
}

const DONE: ChatTurnEvent = { kind: "done" };
const DONE_WITH_DIAGRAM: ChatTurnEvent = { kind: "done", diagramDelivered: true };

function openPalette(): void {
  act(() => void fireEvent.keyDown(document, { key: "k", ctrlKey: true }));
}

describe("ChatPanel 就畫（F3b forceDraw）", () => {
  it("把輸入框內容連 forceDraw 送出，並清空輸入框", () => {
    const cap = capturingRunner([[DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    fireEvent.change(textbox(), { target: { value: "全家記帳" } });
    fireEvent.click(screen.getByTestId("just-draw"));
    expect(cap.requests).toHaveLength(1);
    expect(cap.requests[0]).toMatchObject({ userText: "全家記帳", forceDraw: true });
    expect(textbox().value).toBe("");
  });

  it("空輸入也能就畫：送一句極短「就畫」意圖", () => {
    const cap = capturingRunner([[DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    fireEvent.click(screen.getByTestId("just-draw"));
    expect(cap.requests[0]).toMatchObject({ userText: CHAT_COPY.justDrawLabel, forceDraw: true });
  });
});

describe("ChatPanel 先別畫（F3b parkedPause）", () => {
  it("初始隱藏；剛交付一張圖後才出現", async () => {
    const cap = capturingRunner([[DONE_WITH_DIAGRAM], [DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    expect(screen.queryByTestId("dont-draw")).toBeNull();

    fireEvent.change(textbox(), { target: { value: "我想清楚了" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    expect(await screen.findByTestId("dont-draw")).toBeTruthy();
  });

  it("按下：連 parkedPause 送出，並亮逐字回饋句", async () => {
    const cap = capturingRunner([[DONE_WITH_DIAGRAM], [DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    fireEvent.change(textbox(), { target: { value: "我想清楚了" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    const dontDraw = await screen.findByTestId("dont-draw");

    fireEvent.click(dontDraw);
    expect(cap.requests).toHaveLength(2);
    expect(cap.requests[1].parkedPause).toBe(true);
    expect(cap.requests[1].forceDraw).toBeUndefined();
    const ack = await screen.findByTestId("parked-ack");
    expect(ack.textContent).toBe(CHAT_COPY.dontDrawAck);
  });

  it("沒交付圖的一般輪之後不顯示先別畫", async () => {
    const cap = capturingRunner([[DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    fireEvent.change(textbox(), { target: { value: "先聊聊" } });
    fireEvent.keyDown(textbox(), { key: "Enter" });
    await screen.findByText("先聊聊"); // 等這一輪跑完
    expect(screen.queryByTestId("dont-draw")).toBeNull();
  });
});

describe("ChatPanel 命令面板落地（F3c）", () => {
  it("『就畫』指令等同雙鍵：連 forceDraw 送出", () => {
    const cap = capturingRunner([[DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    fireEvent.change(textbox(), { target: { value: "就照這個畫" } });
    openPalette();
    fireEvent.click(screen.getByTestId("palette-cmd-just-draw"));
    expect(cap.requests[0]).toMatchObject({ userText: "就照這個畫", forceDraw: true });
  });

  it("『聊到哪了』：把這四個字當一般訊息送出（不帶快車道旗標）", () => {
    const cap = capturingRunner([[DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    openPalette();
    fireEvent.click(screen.getByTestId("palette-cmd-where-were-we"));
    expect(cap.requests[0].userText).toBe(PALETTE_COPY.progressText);
    expect(cap.requests[0].forceDraw).toBeUndefined();
    expect(cap.requests[0].parkedPause).toBeUndefined();
  });

  it("『一次倒給你』：只把傾倒提示填進輸入框，不送出", () => {
    const cap = capturingRunner([[DONE]]);
    render(<ChatPanel runTurn={cap.runner} />);
    openPalette();
    fireEvent.click(screen.getByTestId("palette-cmd-dump-it-all"));
    expect(textbox().value).toBe(PALETTE_COPY.dumpFillText);
    expect(cap.requests).toHaveLength(0);
  });
});
