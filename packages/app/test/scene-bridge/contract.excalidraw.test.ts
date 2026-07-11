// T-17 合約測試：鎖住四個上游 API 的形狀（updateScene、getSceneElements、
// convertToExcalidrawElements、匯出），防 @excalidraw 0.x 破壞性升版（ADR-14）。
// updateScene 與 getSceneElements 是掛載後 excalidrawAPI 控制柄的實例方法，無法在
// node 環境取得實例——其「存在與可呼叫」由 packages/app/e2e/ 的瀏覽器合約 spec 收口
// （T-25 一起跑）；本檔鎖模組匯出面與純資料轉換行為。
import "./domStub";
import { describe, it, expect } from "vitest";

describe("合約：@excalidraw/excalidraw 匯出面", () => {
  it("依賴的四類 API 都存在且型別正確", async () => {
    const m = await import("@excalidraw/excalidraw");
    expect(typeof m.convertToExcalidrawElements).toBe("function");
    expect(typeof m.exportToSvg).toBe("function");
    expect(typeof m.exportToBlob).toBe("function");
    // Excalidraw 元件本體（CanvasHost 掛載用；控制柄由它交出）
    expect(m.Excalidraw).toBeDefined();
  });

  it("convertToExcalidrawElements：regenerateIds:false 保留 id、customData 原樣通過", async () => {
    const { convertToExcalidrawElements } = await import("@excalidraw/excalidraw");
    const els = convertToExcalidrawElements(
      [
        {
          type: "rectangle",
          id: "keep-me",
          x: 0,
          y: 0,
          width: 120,
          height: 60,
          customData: { jarvis: { semanticKey: "bridge/甲", frameTag: "bridge" } },
        } as never,
      ],
      { regenerateIds: false },
    );
    const container = els.find((e) => e.id === "keep-me");
    expect(container).toBeDefined();
    expect((container as { customData?: unknown }).customData).toEqual({
      jarvis: { semanticKey: "bridge/甲", frameTag: "bridge" },
    });
  });

  it("convertToExcalidrawElements：label 產生綁定文字子元素（containerId 回指）", async () => {
    const { convertToExcalidrawElements } = await import("@excalidraw/excalidraw");
    const els = convertToExcalidrawElements(
      [{ type: "rectangle", id: "box-1", x: 0, y: 0, width: 120, height: 60, label: { text: "拍發票" } } as never],
      { regenerateIds: false },
    );
    const child = els.find((e) => (e as { containerId?: string }).containerId === "box-1");
    expect(child).toBeDefined();
    expect((child as { text?: string }).text).toBe("拍發票");
    const container = els.find((e) => e.id === "box-1") as { boundElements?: { id: string; type: string }[] };
    expect(container.boundElements?.some((b) => b.type === "text")).toBe(true);
  });

  it("convertToExcalidrawElements：箭頭 start/end 以 id 指涉 → 產生 startBinding/endBinding", async () => {
    const { convertToExcalidrawElements } = await import("@excalidraw/excalidraw");
    const els = convertToExcalidrawElements(
      [
        { type: "rectangle", id: "a", x: 0, y: 0, width: 100, height: 60 },
        { type: "rectangle", id: "b", x: 300, y: 0, width: 100, height: 60 },
        { type: "arrow", id: "a-b", x: 100, y: 30, width: 200, height: 0, start: { id: "a" }, end: { id: "b" } },
      ] as never[],
      { regenerateIds: false },
    );
    const arrowEl = els.find((e) => e.id === "a-b") as {
      startBinding?: { elementId: string } | null;
      endBinding?: { elementId: string } | null;
    };
    expect(arrowEl.startBinding?.elementId).toBe("a");
    expect(arrowEl.endBinding?.elementId).toBe("b");
  });

  it("convertToExcalidrawElements：frame 的 children 成員取得 frameId 歸屬", async () => {
    const { convertToExcalidrawElements } = await import("@excalidraw/excalidraw");
    const els = convertToExcalidrawElements(
      [
        { type: "rectangle", id: "in-frame", x: 10, y: 10, width: 100, height: 60 },
        { type: "frame", id: "f-1", children: ["in-frame"], name: "主圖" },
      ] as never[],
      { regenerateIds: false },
    );
    const member = els.find((e) => e.id === "in-frame") as { frameId?: string | null };
    expect(member.frameId).toBe("f-1");
  });
});

describe("合約：@excalidraw/mermaid-to-excalidraw 匯出面", () => {
  it("parseMermaidToExcalidraw 存在（真解析需瀏覽器 DOM，行為驗證在 e2e 合約 spec）", async () => {
    const m = await import("@excalidraw/mermaid-to-excalidraw");
    expect(typeof m.parseMermaidToExcalidraw).toBe("function");
  });
});
