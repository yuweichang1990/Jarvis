import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkCapacitorOnlyInPlatform,
  checkCoreDoesNotImportApp,
  checkDesktopBridgeOnlyInPlatform,
  checkExcalidrawOnlyInSceneBridge,
  checkGetKeyOnlyInAuthorizedCallers,
  checkKeyMaterialOnlyInKeyVault,
  checkNoNodeBuiltinsInApp,
  checkPlatformImplsOnlyFromComposition,
} from "./rules";
import { scanRepo } from "./scanRepo";

const REPO_ROOT = resolve(__dirname, "..", "..");

describe("architecture guardrail (a): packages/core must not import packages/app", () => {
  it("flags a deliberate violation fixture (bare package-path import)", () => {
    const violating = [
      {
        path: "packages/core/src/router.ts",
        content: `import { something } from "packages/app/src/ui/ChatPanel";\nexport const x = something;`,
      },
    ];
    const violations = checkCoreDoesNotImportApp(violating);
    expect(violations).toHaveLength(1);
    expect(violations[0].rule).toBe("core-no-import-app");
  });

  it("flags a deliberate violation fixture (relative import escaping into app)", () => {
    const violating = [
      {
        path: "packages/core/src/engine/index.ts",
        content: `import { ChatPanel } from "../../../app/src/ui";\nexport const x = ChatPanel;`,
      },
    ];
    expect(checkCoreDoesNotImportApp(violating)).toHaveLength(1);
  });

  it("passes a clean fixture", () => {
    const clean = [{ path: "packages/core/src/router.ts", content: `export const x = 1;` }];
    expect(checkCoreDoesNotImportApp(clean)).toHaveLength(0);
  });

  it("the real packages/core source tree has zero violations", () => {
    const files = scanRepo(REPO_ROOT, "packages/core/src");
    expect(checkCoreDoesNotImportApp(files)).toEqual([]);
  });
});

describe("architecture guardrail (b): Excalidraw only importable inside scene-bridge", () => {
  it("flags a deliberate violation fixture outside scene-bridge", () => {
    const violating = [
      {
        path: "packages/app/src/ui/BadCanvas.ts",
        content: `import { Excalidraw } from "@excalidraw/excalidraw";\nexport const x = Excalidraw;`,
      },
    ];
    const violations = checkExcalidrawOnlyInSceneBridge(violating);
    expect(violations).toHaveLength(1);
    expect(violations[0].rule).toBe("excalidraw-only-in-scene-bridge");
  });

  it("flags a deliberate violation fixture using dynamic import()", () => {
    // Excalidraw's own docs recommend dynamic import() given its bundle size — the scanner
    // must catch this form, not just static `import ... from`.
    const violating = [
      {
        path: "packages/app/src/ui/LazyCanvas.ts",
        content: `export async function load() {\n  const mod = await import("@excalidraw/excalidraw");\n  return mod;\n}`,
      },
    ];
    const violations = checkExcalidrawOnlyInSceneBridge(violating);
    expect(violations).toHaveLength(1);
  });

  it("flags a deliberate violation fixture using a side-effect import", () => {
    const violating = [
      {
        path: "packages/app/src/ui/styles.ts",
        content: `import "@excalidraw/excalidraw/index.css";\nexport const marker = true;`,
      },
    ];
    const violations = checkExcalidrawOnlyInSceneBridge(violating);
    expect(violations).toHaveLength(1);
  });

  it("does not flag a violating import that only appears inside a line comment", () => {
    const commentedOut = [
      {
        path: "packages/app/src/ui/BadCanvas.ts",
        content: `// import { Excalidraw } from "@excalidraw/excalidraw"; -- left here as a note\nexport const x = 1;`,
      },
    ];
    expect(checkExcalidrawOnlyInSceneBridge(commentedOut)).toHaveLength(0);
  });

  it("does not flag a violating import that only appears inside a block comment", () => {
    const commentedOut = [
      {
        path: "packages/app/src/ui/BadCanvas.ts",
        content: `/*\nimport { Excalidraw } from "@excalidraw/excalidraw";\n*/\nexport const x = 1;`,
      },
    ];
    expect(checkExcalidrawOnlyInSceneBridge(commentedOut)).toHaveLength(0);
  });

  it("still flags a real violation on a line that also carries a URL-bearing trailing comment", () => {
    // Guards against a naive comment-stripper that truncates a line at the first "//" it sees
    // (which would wrongly eat the rest of a line containing "https://..."). Ours only blanks
    // whole lines whose first non-whitespace characters are "//", so this must still be caught.
    const violating = [
      {
        path: "packages/app/src/ui/BadCanvas.ts",
        content: `import { Excalidraw } from "@excalidraw/excalidraw"; // see https://libraries.io/npm/@excalidraw%2Fexcalidraw\nexport const x = Excalidraw;`,
      },
    ];
    expect(checkExcalidrawOnlyInSceneBridge(violating)).toHaveLength(1);
  });

  it("allows the same import inside scene-bridge", () => {
    const clean = [
      {
        path: "packages/app/src/scene-bridge/index.ts",
        content: `import { Excalidraw } from "@excalidraw/excalidraw";\nexport const x = Excalidraw;`,
      },
    ];
    expect(checkExcalidrawOnlyInSceneBridge(clean)).toHaveLength(0);
  });

  it("the real packages/app source tree has zero violations", () => {
    const files = scanRepo(REPO_ROOT, "packages/app/src");
    expect(checkExcalidrawOnlyInSceneBridge(files)).toEqual([]);
  });
});

describe("architecture guardrail (c): raw key material only readable inside key-vault", () => {
  it("flags a deliberate violation fixture outside key-vault (plugin import)", () => {
    const violating = [
      {
        path: "packages/app/src/api-client/index.ts",
        content: `import { SecureStorage } from "@aparajita/capacitor-secure-storage";\nexport const s = SecureStorage;`,
      },
    ];
    expect(checkKeyMaterialOnlyInKeyVault(violating).length).toBeGreaterThanOrEqual(1);
  });

  it("flags a deliberate violation fixture outside key-vault (raw-read call)", () => {
    const violating = [
      {
        path: "packages/app/src/ui/Settings.ts",
        content: `export function leak() { return readKeyMaterial(); }`,
      },
    ];
    expect(checkKeyMaterialOnlyInKeyVault(violating).length).toBeGreaterThanOrEqual(1);
  });

  it("flags a deliberate violation fixture: a literal sk-ant- key string outside key-vault", () => {
    const violating = [
      {
        path: "packages/core/src/router.ts",
        content: `export const DEBUG_KEY = "sk-ant-fake00000000000000000000000000";`,
      },
    ];
    const violations = checkKeyMaterialOnlyInKeyVault(violating);
    expect(violations.length).toBeGreaterThanOrEqual(1);
    expect(violations.some((v) => v.detail.includes("sk-ant-"))).toBe(true);
  });

  it("flags a literal sk-ant- key string even in packages/shell (broader scope than the app-only checks)", () => {
    const violating = [
      {
        path: "packages/shell/capacitor.config.ts",
        content: `export const oops = "sk-ant-fake00000000000000000000000000";`,
      },
    ];
    expect(checkKeyMaterialOnlyInKeyVault(violating).length).toBeGreaterThanOrEqual(1);
  });

  it("allows the plugin *import* inside platform/capacitor (adjudicated for X-02), but still flags it in ui/", () => {
    const files = [
      {
        path: "packages/app/src/platform/capacitor/keyStorage.ts",
        content: `import { SecureStorage } from "@aparajita/capacitor-secure-storage";\nexport const plugin = SecureStorage;`,
      },
      {
        path: "packages/app/src/ui/Sneaky.tsx",
        content: `import { SecureStorage } from "@aparajita/capacitor-secure-storage";\nexport const s = SecureStorage;`,
      },
    ];
    const violations = checkKeyMaterialOnlyInKeyVault(files);
    expect(violations).toHaveLength(1);
    expect(violations[0].file).toBe("packages/app/src/ui/Sneaky.tsx");
  });

  it("still flags readKeyMaterial calls and sk-ant- literals inside platform/capacitor", () => {
    const files = [
      {
        path: "packages/app/src/platform/capacitor/keyStorage.ts",
        content: `export function leak() { return readKeyMaterial(); }\nconst k = "sk-ant-fake00000000000000000000000000";`,
      },
    ];
    expect(checkKeyMaterialOnlyInKeyVault(files).length).toBeGreaterThanOrEqual(2);
  });

  it("allows the same code inside key-vault", () => {
    const clean = [
      {
        path: "packages/app/src/key-vault/index.ts",
        content: `import { SecureStorage } from "@aparajita/capacitor-secure-storage";\nexport function readKeyMaterial() { return SecureStorage; }\nconst realKeyLooksLike = "sk-ant-not-a-real-secret";`,
      },
    ];
    expect(checkKeyMaterialOnlyInKeyVault(clean)).toHaveLength(0);
  });

  it("does not flag a literal sk-ant- string that only appears inside a comment", () => {
    const commentedOut = [
      {
        path: "packages/core/src/router.ts",
        content: `// example key shape: "sk-ant-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"\nexport const x = 1;`,
      },
    ];
    expect(checkKeyMaterialOnlyInKeyVault(commentedOut)).toHaveLength(0);
  });

  it("the real packages/app source tree has zero violations", () => {
    const files = scanRepo(REPO_ROOT, "packages/app/src");
    expect(checkKeyMaterialOnlyInKeyVault(files)).toEqual([]);
  });

  it("the real packages/core and packages/shell source trees have zero literal key leaks", () => {
    const files = [
      ...scanRepo(REPO_ROOT, "packages/core/src"),
      ...scanRepo(REPO_ROOT, "packages/shell"),
    ];
    expect(checkKeyMaterialOnlyInKeyVault(files)).toEqual([]);
  });
});

describe("architecture guardrail (d): getKey() callable only from key-vault and api-client", () => {
  it("flags a deliberate violation fixture: a UI component calling vault.getKey()", () => {
    const violating = [
      {
        path: "packages/app/src/ui/Settings.tsx",
        content: `import { vault } from "../key-vault";\nexport async function leak() { return vault.getKey(); }`,
      },
    ];
    const violations = checkGetKeyOnlyInAuthorizedCallers(violating);
    expect(violations).toHaveLength(1);
    expect(violations[0].rule).toBe("get-key-only-in-authorized-callers");
  });

  it("flags a bare getKey(...) call outside the allow-list too", () => {
    const violating = [
      {
        path: "packages/app/src/engine-host/assemble.ts",
        content: `import { getKey } from "../key-vault";\nexport const p = () => getKey();`,
      },
    ];
    expect(checkGetKeyOnlyInAuthorizedCallers(violating).length).toBeGreaterThanOrEqual(1);
  });

  it("allows getKey call sites inside key-vault and api-client", () => {
    const clean = [
      {
        path: "packages/app/src/key-vault/keyVault.ts",
        content: `export async function getKey() { return "x"; }\nconst self = () => getKey();`,
      },
      {
        path: "packages/app/src/api-client/apiClient.ts",
        content: `import { getKey } from "../key-vault";\nconst k = await getKey();`,
      },
    ];
    expect(checkGetKeyOnlyInAuthorizedCallers(clean)).toHaveLength(0);
  });

  it("does not flag a getKey mention that only appears inside a comment", () => {
    const commentedOut = [
      {
        path: "packages/app/src/ui/Settings.tsx",
        content: `// Settings never calls getKey() directly; it goes through validateKey/setKey.\nexport const x = 1;`,
      },
    ];
    expect(checkGetKeyOnlyInAuthorizedCallers(commentedOut)).toHaveLength(0);
  });

  it("does not flag identifiers that merely contain the substring (e.g. targetKey(...))", () => {
    const lookalike = [
      {
        path: "packages/app/src/ui/Foo.tsx",
        content: `function targetKey(x: string) { return x; }\nexport const y = targetKey("a");`,
      },
    ];
    expect(checkGetKeyOnlyInAuthorizedCallers(lookalike)).toHaveLength(0);
  });

  // 真樹掃描刻意只涵蓋 src/、整批豁免 test/（測試檔以假件合法操演 getKey）——這是現狀的
  // 刻意選擇（T-20 安全複審 M5）：未來若加入「讀真實金鑰」的整合測試，該測試檔必須納入掃描。
  it("the real packages/app source tree has zero violations", () => {
    const files = scanRepo(REPO_ROOT, "packages/app/src");
    expect(checkGetKeyOnlyInAuthorizedCallers(files)).toEqual([]);
  });
});

describe("architecture guardrail (e): @capacitor/* only in platform/capacitor and packages/shell", () => {
  it("flags a shared module importing @capacitor/filesystem (red fixture)", () => {
    const violating = [
      {
        path: "packages/app/src/dossier-writer/types.ts",
        content: `import type { Directory } from "@capacitor/filesystem";\nexport type D = Directory;`,
      },
    ];
    const violations = checkCapacitorOnlyInPlatform(violating);
    expect(violations).toHaveLength(1);
    expect(violations[0].rule).toBe("capacitor-only-in-platform");
  });

  it("flags @capacitor-community/* too, and the future packages/desktop is covered", () => {
    const violating = [
      {
        path: "packages/desktop/src/main.ts",
        content: `import { SpeechRecognition } from "@capacitor-community/speech-recognition";\nexport const x = SpeechRecognition;`,
      },
    ];
    expect(checkCapacitorOnlyInPlatform(violating)).toHaveLength(1);
  });

  it("allows the capacitor adapter and the native shell", () => {
    const clean = [
      {
        path: "packages/app/src/platform/capacitor/index.ts",
        content: `import { Filesystem } from "@capacitor/filesystem";\nexport const fs = Filesystem;`,
      },
      {
        path: "packages/shell/capacitor.config.ts",
        content: `import type { CapacitorConfig } from "@capacitor/cli";\nexport const c: CapacitorConfig = {};`,
      },
    ];
    expect(checkCapacitorOnlyInPlatform(clean)).toHaveLength(0);
  });

  it("the real packages/app, shell and desktop trees have zero violations", () => {
    const files = [
      ...scanRepo(REPO_ROOT, "packages/app/src"),
      ...scanRepo(REPO_ROOT, "packages/shell"),
      ...scanRepo(REPO_ROOT, "packages/desktop"),
    ];
    expect(checkCapacitorOnlyInPlatform(files)).toEqual([]);
  });
});

describe("architecture guardrail (f): jarvisDesktop bridge name confined to platform/desktop, detect.ts and the preload", () => {
  it("flags a UI component touching the bridge global (red fixture)", () => {
    const violating = [
      {
        path: "packages/app/src/ui/Settings.tsx",
        content: `export function reveal() { return (window as any).jarvisDesktop.revealInFolder("x"); }`,
      },
    ];
    const violations = checkDesktopBridgeOnlyInPlatform(violating);
    expect(violations).toHaveLength(1);
    expect(violations[0].rule).toBe("desktop-bridge-only-in-platform");
  });

  it("allows the desktop adapter, the detector and the preload; exempts test files", () => {
    const clean = [
      {
        path: "packages/app/src/platform/desktop/index.ts",
        content: `const bridge = (window as any).jarvisDesktop;\nexport const b = bridge;`,
      },
      {
        path: "packages/app/src/platform/detect.ts",
        content: `export function d(w: { jarvisDesktop?: unknown }) { return w.jarvisDesktop !== undefined; }`,
      },
      {
        path: "packages/desktop/src/preload.ts",
        content: `contextBridge.exposeInMainWorld("jarvisDesktop", {});`,
      },
      {
        path: "packages/app/test/platform/detect.test.ts",
        content: `expect(detectPlatform({ jarvisDesktop: {} })).toBe("windows");`,
      },
    ];
    expect(checkDesktopBridgeOnlyInPlatform(clean)).toHaveLength(0);
  });

  it("does not flag a mention that only appears inside a comment", () => {
    const commentedOut = [
      {
        path: "packages/app/src/ui/Settings.tsx",
        content: `// the jarvisDesktop bridge is wired by X-03\nexport const x = 1;`,
      },
    ];
    expect(checkDesktopBridgeOnlyInPlatform(commentedOut)).toHaveLength(0);
  });

  it("the real packages/app, shell and desktop trees have zero violations", () => {
    const files = [
      ...scanRepo(REPO_ROOT, "packages/app/src"),
      ...scanRepo(REPO_ROOT, "packages/shell"),
      ...scanRepo(REPO_ROOT, "packages/desktop"),
    ];
    expect(checkDesktopBridgeOnlyInPlatform(files)).toEqual([]);
  });
});

describe("architecture guardrail (g): no Node built-ins or electron inside packages/app/src", () => {
  it("flags fs, node:-prefixed and subpath imports (red fixtures)", () => {
    const violating = [
      { path: "packages/app/src/a.ts", content: `import { readFileSync } from "fs";\nexport const x = readFileSync;` },
      { path: "packages/app/src/b.ts", content: `import { join } from "node:path";\nexport const y = join;` },
      { path: "packages/app/src/c.ts", content: `import fsp from "fs/promises";\nexport const z = fsp;` },
      { path: "packages/app/src/d.ts", content: `import { app } from "electron";\nexport const w = app;` },
      { path: "packages/app/src/e.ts", content: `import { randomBytes } from "crypto";\nexport const v = randomBytes;` },
      { path: "packages/app/src/f.ts", content: `import { Readable } from "stream";\nexport const u = Readable;` },
    ];
    expect(checkNoNodeBuiltinsInApp(violating)).toHaveLength(6);
  });

  it("does not flag lookalike package names or files outside packages/app/src", () => {
    const clean = [
      { path: "packages/app/src/ok.ts", content: `import { thing } from "pathfinder";\nexport const x = thing;` },
      { path: "packages/desktop/src/main.ts", content: `import { app } from "electron";\nexport const y = app;` },
      { path: "packages/app/e2e/helpers.ts", content: `import { resolve } from "node:path";\nexport const z = resolve;` },
    ];
    expect(checkNoNodeBuiltinsInApp(clean)).toHaveLength(0);
  });

  it("the real packages/app/src tree has zero violations", () => {
    const files = scanRepo(REPO_ROOT, "packages/app/src");
    expect(checkNoNodeBuiltinsInApp(files)).toEqual([]);
  });
});

describe("architecture guardrail (h): platform adapter impls importable only from platform/index.ts", () => {
  it("flags a feature module importing an adapter directly (red fixture, relative path)", () => {
    const violating = [
      {
        path: "packages/app/src/ui/FileCabinet.tsx",
        content: `import { createWebPlatformServices } from "../platform/web";\nexport const s = createWebPlatformServices;`,
      },
    ];
    const violations = checkPlatformImplsOnlyFromComposition(violating);
    expect(violations).toHaveLength(1);
    expect(violations[0].rule).toBe("platform-impls-only-from-composition");
  });

  it("flags the app-shell reaching past the exit point into an adapter subfile", () => {
    const violating = [
      {
        path: "packages/app/src/app-shell/AppShell.tsx",
        content: `import { desktopFs } from "../platform/desktop/fsAdapter";\nexport const f = desktopFs;`,
      },
    ];
    expect(checkPlatformImplsOnlyFromComposition(violating)).toHaveLength(1);
  });

  it("allows platform/index.ts, adapter-internal imports, platform/types and tests", () => {
    const clean = [
      {
        path: "packages/app/src/platform/index.ts",
        content: `import { createWebPlatformServices } from "./web";\nexport const r = createWebPlatformServices;`,
      },
      {
        path: "packages/app/src/platform/web/index.ts",
        content: `import { helper } from "./helper";\nexport const h = helper;`,
      },
      {
        path: "packages/app/src/ui/FileCabinetTypes.ts",
        content: `import type { Directory } from "../platform/types";\nexport type D = Directory;`,
      },
      {
        path: "packages/app/test/platform/resolve.test.ts",
        content: `import { createDesktopPlatformServices } from "../../src/platform/desktop";\nexport const t = createDesktopPlatformServices;`,
      },
    ];
    expect(checkPlatformImplsOnlyFromComposition(clean)).toHaveLength(0);
  });

  it("the real packages/app tree has zero violations", () => {
    const files = scanRepo(REPO_ROOT, "packages/app");
    expect(checkPlatformImplsOnlyFromComposition(files)).toEqual([]);
  });
});

describe("architecture guardrail (d) hardening: reference and string-index shapes (T-20 security review)", () => {
  it("flags a property-reference assignment without a call (const g = vault.getKey)", () => {
    const violating = [
      {
        path: "packages/app/src/ui/Sneaky.tsx",
        content: `import { vault } from "../key-vault";\nconst grab = vault.getKey;\nexport const p = grab;`,
      },
    ];
    expect(checkGetKeyOnlyInAuthorizedCallers(violating).length).toBeGreaterThanOrEqual(1);
  });

  it('flags a string-index access (vault["getKey"])', () => {
    const violating = [
      {
        path: "packages/app/src/ui/Sneakier.tsx",
        content: `import { vault } from "../key-vault";\nexport const f = vault["getKey"];`,
      },
    ];
    expect(checkGetKeyOnlyInAuthorizedCallers(violating).length).toBeGreaterThanOrEqual(1);
  });
});
