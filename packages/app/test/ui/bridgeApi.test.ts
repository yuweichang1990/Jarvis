// M2：toBridgeApi 把 excalidrawAPI 控制柄收窄成 SceneBridge 要的 ExcalidrawApiLike。
// 只對 getAppState 那格做窄轉型（AppState 少索引簽章），其餘三介面維持 TS 結構檢查。
// 本煙霧測試確認：對「真實 ExcalidrawImperativeAPI 形狀」的物件呼叫不拋例外、四介面可用、
// getAppState 原樣透傳。不驅動真正的 bindExcalidrawApi（動態載入 Excalidraw 已由合約測試覆蓋）。
import { describe, it, expect } from "vitest";
import { toBridgeApi } from "../../src/ui/CanvasHost";

describe("toBridgeApi", () => {
  it("對真實 ExcalidrawImperativeAPI 形狀物件不拋例外，四介面可呼叫、getAppState 原樣透傳", () => {
    const appState = { viewBackgroundColor: "#ffffff", zoom: { value: 1 } };
    const files = { img1: { id: "img1" } };
    const shapedApi = {
      updateScene: () => {},
      getSceneElements: () => [],
      getAppState: () => appState,
      getFiles: () => files,
      // 真件還有很多欄位；toBridgeApi 只取這四個。
      history: {},
      scrollToContent: () => {},
      refresh: () => {},
    };

    const bridge = toBridgeApi(shapedApi as never);
    expect(() => bridge.updateScene({ elements: [] })).not.toThrow();
    expect(bridge.getSceneElements()).toEqual([]);
    expect(bridge.getAppState()).toBe(appState);
    expect(bridge.getFiles()).toBe(files);
  });
});
