import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkCoreDoesNotImportApp,
  checkExcalidrawOnlyInSceneBridge,
  checkKeyMaterialOnlyInKeyVault,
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
