// 共用測試腳手架：CanvasHost 元件測試用的假畫布掛載件與指標事件輔助。
// 目的：元件測試不真的渲染 Excalidraw（jsdom 下太重且需要 canvas），改注入 StubMount，
// 只記錄它收到的 props 並立刻回吐一個假 excalidrawAPI，讓 bindApi 接線可被觀察。
import { useEffect } from "react";
import type { CanvasMountComponent } from "../../src/ui/CanvasHost";

/** 假 excalidrawAPI：本層測試不呼叫其方法，只用來觀察 bindApi 是否收到控制柄。 */
export const fakeExcalidrawApi = {
  updateScene: () => {},
  getSceneElements: () => [],
  getAppState: () => ({}),
  getFiles: () => ({}),
} as const;

export interface StubMountProbe {
  StubMount: CanvasMountComponent;
  /** 依渲染順序記下每次收到的 penModeEnabled。 */
  penModeSeen: (boolean | undefined)[];
  /** 依渲染順序記下每次收到的 uiTheme（佈景主題轉交斷言用）。 */
  uiThemeSeen: (string | undefined)[];
}

/** 建一個假掛載件：渲染一個占位 div，掛載後立即把假 API 交回宿主。 */
export function makeStubMount(): StubMountProbe {
  const penModeSeen: (boolean | undefined)[] = [];
  const uiThemeSeen: (string | undefined)[] = [];
  const StubMount: CanvasMountComponent = ({ penModeEnabled, uiTheme, onExcalidrawAPI, children }) => {
    penModeSeen.push(penModeEnabled);
    uiThemeSeen.push(uiTheme);
    useEffect(() => {
      onExcalidrawAPI?.(fakeExcalidrawApi as unknown as Parameters<NonNullable<typeof onExcalidrawAPI>>[0]);
    }, [onExcalidrawAPI]);
    return <div data-testid="stub-canvas">{children}</div>;
  };
  return { StubMount, penModeSeen, uiThemeSeen };
}

/**
 * 在 target 上派發一個 pointerdown。jsdom 不保證有 PointerEvent 建構子，且 fireEvent 未必
 * 帶 pointerType，所以直接派一個定義了 pointerType/pointerId 的原生 Event，穩定觸發
 * capture 階段監聽器（CanvasHost 的中斷偵測與宿主攔截都掛在 capture 階段）。
 */
export function dispatchPointerDown(
  target: HTMLElement,
  pointerType: string,
  pointerId = 1,
): void {
  const event = new Event("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
}
