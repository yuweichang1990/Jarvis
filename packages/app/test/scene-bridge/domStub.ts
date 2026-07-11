// 最小 DOM 樁：只為讓 @excalidraw/excalidraw 的模組頂層讀取（window、document、
// navigator）在 node 測試環境不炸，不模擬任何真實渲染行為。真渲染的合約驗證在
// Playwright 層（packages/app/e2e/）。
const noop = (): void => undefined;
const g = globalThis as Record<string, unknown>;
if (typeof g.window === "undefined") {
  g.window = g;
  g.addEventListener = noop;
  g.removeEventListener = noop;
  g.dispatchEvent = () => true;
  g.document = {
    createElement: () => ({
      style: {},
      // 2d context 樁：ImageExportDialog 等模組頂層會探測 'filter' in ctx
      getContext: () => ({ filter: "", canvas: {}, measureText: () => ({ width: 0 }), save: noop, restore: noop, scale: noop, translate: noop, clearRect: noop, fillRect: noop }),
      addEventListener: noop, setAttribute: noop, appendChild: noop,
    }),
    addEventListener: noop,
    removeEventListener: noop,
    documentElement: { style: {} },
    body: { appendChild: noop, removeChild: noop },
    fonts: { add: noop, load: () => Promise.resolve([]), check: () => false },
  };
  try {
    Object.defineProperty(g, "navigator", { value: { userAgent: "node-test", platform: "node", maxTouchPoints: 0, language: "zh-TW" }, configurable: true });
  } catch { /* node 21+ 已有唯讀 navigator，沿用即可 */ }
  g.location = { origin: "http://localhost", href: "http://localhost/", protocol: "http:", host: "localhost", hostname: "localhost", search: "", hash: "" };
  (g.window as Record<string, unknown>).location = g.location;
  g.matchMedia = () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
  (g.window as Record<string, unknown>).matchMedia = g.matchMedia;
  g.localStorage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop, key: () => null, length: 0 };
  g.sessionStorage = g.localStorage;
  g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(0), 0);
  g.cancelAnimationFrame = noop;
  g.devicePixelRatio = 1;
  g.ResizeObserver = class { observe = noop; unobserve = noop; disconnect = noop; };
  // polyfill.ts 會直接摸這些建構子的 prototype
  class ElementStub { addEventListener = noop; removeEventListener = noop; setAttribute = noop; style = {}; }
  g.Element = ElementStub;
  g.HTMLElement = class extends ElementStub {};
  g.SVGElement = class extends ElementStub {};
  g.HTMLCanvasElement = class extends ElementStub {};
  g.Image = class extends ElementStub {};
  g.DOMRect = class { x = 0; y = 0; width = 0; height = 0; };
  g.CSS = { supports: () => false };
  g.FontFace = class { load = () => Promise.resolve(this); };
  g.EventTarget = g.EventTarget ?? class { addEventListener = noop; removeEventListener = noop; dispatchEvent = () => true; };
}
