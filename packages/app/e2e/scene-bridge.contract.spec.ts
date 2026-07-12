// T-17 合約測試的瀏覽器半段（T-25 已啟用）。單元層（test/scene-bridge/
// contract.excalidraw.test.ts）鎖模組匯出面與 convertToExcalidrawElements 純資料行為；
// 這裡收口必須真瀏覽器才能驗的三件事：
//   1. excalidrawAPI 控制柄實例的 updateScene 與 getSceneElements 往返一致；
//   2. parseMermaidToExcalidraw 對五種原生圖型的真解析——importMermaid 現在只解析＋補鍵
//      （不上畫，決策 2026-07-12 sceneport-async-batch-draw），要接著 await applySkeleton
//      把補鍵骨架真的畫上畫布，再讀場景驗證；
//   3. exportToSvg／exportToBlob 的真匯出（SVG 有內容、PNG 有位元組）。
// 對應 06-tasks T-17 卡「四條合約測試防 0.x 破壞性升版」的真渲染側另一半。
// 測試掛鉤走 app 主殼的 e2e 縫（src/app-shell/AppShell.tsx，僅測試模式啟用）。
import { test, expect } from "playwright/test";
import { openApp, waitForCanvas } from "./helpers";

const NATIVE_SAMPLES: Record<string, string> = {
  flowchart: "flowchart LR\n  a[使用者] --> b[記帳]",
  sequence:
    "sequenceDiagram\n  participant U as 使用者\n  participant S as 系統\n  U->>S: 記一筆\n  S-->>U: 存好了",
  class: "classDiagram\n  class Expense {\n    +amount\n  }\n  class User\n  User --> Expense",
  state: "stateDiagram-v2\n  [*] --> 記帳中\n  記帳中 --> 已存檔",
  er: "erDiagram\n  USER ||--o{ EXPENSE : has",
};

test("合約 1：updateScene 與 getSceneElements 往返一致", async ({ page }) => {
  await openApp(page);
  await waitForCanvas(page);
  const counts = await page.evaluate(() => {
    const h = (window as unknown as { __jarvisTest: unknown }).__jarvisTest as {
      loadSceneDocument(scene: { elements: unknown[] }): void;
      readSceneDocument(): { elements: unknown[] };
    };
    const scene = {
      elements: [
        { id: "rt1", type: "rectangle", x: 0, y: 0, width: 60, height: 40 },
        { id: "rt2", type: "ellipse", x: 100, y: 0, width: 60, height: 40 },
      ],
    };
    h.loadSceneDocument(scene);
    const back = h.readSceneDocument();
    return { loaded: scene.elements.length, read: back.elements.length };
  });
  expect(counts.read).toBe(counts.loaded);
});

for (const [kind, mmd] of Object.entries(NATIVE_SAMPLES)) {
  test(`合約 2（${kind}）：mermaid 真解析＋applySkeleton 可轉入畫布成為元素`, async ({ page }) => {
    await openApp(page);
    await waitForCanvas(page);
    const result = await page.evaluate(async (source) => {
      const h = (window as unknown as { __jarvisTest: unknown }).__jarvisTest as {
        importMermaid(m: string): Promise<unknown[]>;
        applySkeleton(sk: unknown, mode: string): Promise<{ status: string }>;
        readScene(): { nodes: unknown[] };
      };
      // importMermaid 只解析＋補鍵；真的上畫要等 applySkeleton 落定（畫完才 resolve）。
      const skeletons = await h.importMermaid(source);
      const outcome = await h.applySkeleton(skeletons, "draft");
      return { skeletons: skeletons.length, status: outcome.status, nodes: h.readScene().nodes.length };
    }, mmd);
    expect(result.skeletons).toBeGreaterThan(0);
    expect(result.status).toBe("completed");
    expect(result.nodes).toBeGreaterThan(0);
  });
}

test("合約 3：真匯出——SVG 有內容、PNG 有位元組", async ({ page }) => {
  await openApp(page);
  await waitForCanvas(page);
  const sizes = await page.evaluate(async () => {
    const h = (window as unknown as { __jarvisTest: unknown }).__jarvisTest as {
      loadSceneDocument(scene: { elements: unknown[] }): void;
      exportSceneSize(fmt: "svg" | "png"): Promise<number>;
    };
    h.loadSceneDocument({
      elements: [{ id: "ex1", type: "rectangle", x: 0, y: 0, width: 80, height: 50 }],
    });
    return { svg: await h.exportSceneSize("svg"), png: await h.exportSceneSize("png") };
  });
  expect(sizes.svg).toBeGreaterThan(100);
  expect(sizes.png).toBeGreaterThan(100);
});
