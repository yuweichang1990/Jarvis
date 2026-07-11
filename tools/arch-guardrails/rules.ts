// Architecture guardrails for the jarvis monorepo (see docs/devplan-app-v1/02-components.md §6
// and docs/devplan-crossplatform-v1/PLAN.md §4.8 for rules e–h).
//
// Pure scanning functions: each takes an in-memory file list (SourceFile[]) so the rule logic
// itself stays a deterministic, easily-testable pure function; scanRepo.ts is the thin
// disk-reading adapter that feeds real files into these functions for the integration check
// against the actual source tree.
//
// Shared limitation (applies to every rule here, a–h): these are text scans, not an AST —
// dynamic string composition (e.g. vault["get" + "Key"], await import(someVar)) slips through.

import { builtinModules } from "node:module";

export interface SourceFile {
  /** POSIX-style path relative to the repo root, e.g. "packages/app/src/ui/ChatPanel.tsx" */
  path: string;
  content: string;
}

export interface Violation {
  file: string;
  rule: string;
  detail: string;
}

// Three import shapes are covered: `import x from "y"` / `import { x } from "y"` (and
// `require("y")`), dynamic `import("y")` (Excalidraw's own docs recommend this for its bundle
// size), and side-effect-only `import "y"` (e.g. a stylesheet import with no bindings). The
// three patterns are syntactically disjoint, so a single import statement is never matched twice.
const NAMED_OR_REQUIRE_IMPORT_PATTERN = /(?:from\s+|require\(\s*)["']([^"']+)["']/g;
const DYNAMIC_IMPORT_PATTERN = /import\s*\(\s*["']([^"']+)["']/g;
const SIDE_EFFECT_IMPORT_PATTERN = /import\s+["']([^"']+)["']/g;

function extractImportSpecifiers(content: string): string[] {
  const specifiers: string[] = [];
  for (const pattern of [
    NAMED_OR_REQUIRE_IMPORT_PATTERN,
    DYNAMIC_IMPORT_PATTERN,
    SIDE_EFFECT_IMPORT_PATTERN,
  ]) {
    const regex = new RegExp(pattern); // fresh instance: avoids shared lastIndex across calls
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

/**
 * Strips comments before any pattern scan, so a commented-out import or key literal (e.g. an
 * example in a doc comment) doesn't register as a live violation. Deliberately simple, not a
 * real parser: only block comments (`/* ... *`+`/`, including multi-line) and *whole-line* `//`
 * comments (line's first non-whitespace characters are `//`) are stripped. A trailing inline
 * `//` comment, or a `//` that appears inside a string literal partway through a line (e.g. a
 * `"https://..."` URL), is deliberately left untouched — that's the line the reviewer asked to
 * cover with a "URL string doesn't false-positive" test.
 */
function stripComments(content: string): string {
  const withoutBlockComments = content.replace(/\/\*[\s\S]*?\*\//g, "");
  return withoutBlockComments
    .split("\n")
    .map((line) => (/^\s*\/\//.test(line) ? "" : line))
    .join("\n");
}

/** Resolves a relative import specifier against the importing file's path, POSIX-style. */
function resolveRelative(fromFile: string, specifier: string): string {
  const stack = fromFile.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "." || part === "") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

/** Rule (a): packages/core must never import anything from packages/app. */
export function checkCoreDoesNotImportApp(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/core/")) continue;
    const scanned = stripComments(file.content);
    for (const specifier of extractImportSpecifiers(scanned)) {
      if (specifier.includes("packages/app")) {
        violations.push({
          file: file.path,
          rule: "core-no-import-app",
          detail: `imports "${specifier}"`,
        });
      } else if (specifier.startsWith(".")) {
        const resolved = resolveRelative(file.path, specifier);
        if (resolved.startsWith("packages/app/")) {
          violations.push({
            file: file.path,
            rule: "core-no-import-app",
            detail: `relative import "${specifier}" resolves to "${resolved}"`,
          });
        }
      }
    }
  }
  return violations;
}

/** Rule (b): only packages/app/src/scene-bridge/ may import Excalidraw. */
const EXCALIDRAW_IMPORT_PATTERN = /^(@excalidraw\/|excalidraw$)/;

export function checkExcalidrawOnlyInSceneBridge(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/app/src/")) continue;
    if (file.path.startsWith("packages/app/src/scene-bridge/")) continue;
    const scanned = stripComments(file.content);
    for (const specifier of extractImportSpecifiers(scanned)) {
      if (EXCALIDRAW_IMPORT_PATTERN.test(specifier)) {
        violations.push({
          file: file.path,
          rule: "excalidraw-only-in-scene-bridge",
          detail: `imports "${specifier}"`,
        });
      }
    }
  }
  return violations;
}

/**
 * Rule (c): raw API-key material may only be read inside packages/app/src/key-vault/.
 *
 * Three checks, all skipped inside key-vault itself:
 *  1. Importing a secure-storage/keychain-like plugin package (scoped to packages/app/src/,
 *     since that's where the API-key-handling code paths live in this monorepo).
 *  2. Calling the designated raw-read marker `readKeyMaterial(...)` (scoped to packages/app/src/
 *     too) — the name future implementers (T-20) should use for the one function that actually
 *     touches the underlying storage API.
 *  3. A literal `sk-ant-...` string (the real Anthropic key prefix) anywhere under packages/ —
 *     broader scope than 1–2, because an accidentally-hardcoded real key is a leak no matter
 *     which package it lands in (fixture, default constant, debug log, ...).
 *
 * Still coarse-grained by design (a static text scan, not a real parser). The getKey()
 * call-site allow-list lives in rule (d) below (added by T-20); security-reviewer re-audit
 * of this module against the real KeyVault implementation is part of T-20's closing review.
 */
const KEY_STORAGE_IMPORT_PATTERN = /secure-storage|keychain/i;
const RAW_KEY_READ_CALL_PATTERN = /\breadKeyMaterial\s*\(/;
const RAW_KEY_LITERAL_PATTERN = /["'`]sk-ant-/;

export function checkKeyMaterialOnlyInKeyVault(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/")) continue;
    if (file.path.startsWith("packages/app/src/key-vault/")) continue;

    const scanned = stripComments(file.content);

    if (file.path.startsWith("packages/app/src/")) {
      // The capacitor platform adapter may *import* the secure-storage plugin package — it only
      // constructs the plugin object and hands it to key-vault's createKeychainStorage; plaintext
      // key material still never leaves key-vault (readKeyMaterial / sk-ant- checks below still
      // apply to it). Adjudicated 2026-07-11 to resolve rule (c) vs PLAN §4.4 (X-02).
      const mayImportKeyStoragePlugin = file.path.startsWith("packages/app/src/platform/capacitor/");
      if (!mayImportKeyStoragePlugin) {
        for (const specifier of extractImportSpecifiers(scanned)) {
          if (KEY_STORAGE_IMPORT_PATTERN.test(specifier)) {
            violations.push({
              file: file.path,
              rule: "key-material-only-in-key-vault",
              detail: `imports secure-storage-like package "${specifier}"`,
            });
          }
        }
      }
      if (RAW_KEY_READ_CALL_PATTERN.test(scanned)) {
        violations.push({
          file: file.path,
          rule: "key-material-only-in-key-vault",
          detail: "calls readKeyMaterial(...) outside key-vault",
        });
      }
    }

    if (RAW_KEY_LITERAL_PATTERN.test(scanned)) {
      violations.push({
        file: file.path,
        rule: "key-material-only-in-key-vault",
        detail: "contains a literal sk-ant- prefixed string outside key-vault",
      });
    }
  }
  return violations;
}

/**
 * Rule (d): `getKey(...)` — the raw-key handout — may only be *called* from the two modules
 * that legitimately touch key material: packages/app/src/key-vault/ (owner) and
 * packages/app/src/api-client/ (injects the key into the request header at call time,
 * per 03-interfaces §4.3 "本函式不得從 key-vault 與 api-client 之外的模組呼叫").
 *
 * Scope is packages/app/src/ only (test files exercise getKey legitimately). Three shapes are
 * detected (T-20 security-review hardening): direct calls `getKey(` / `vault.getKey(`,
 * un-called property references `const g = vault.getKey`, and string-index access
 * `vault["getKey"]`. Word boundaries keep lookalikes (targetKey, widgetKey) from matching.
 *
 * Known limits of this text scan (deliberate, documented): dynamically composed access
 * (`vault["get" + "Key"]`), aliased re-exports, and reflection can slip through — same
 * inherent boundary as rule (c)'s dynamic string composition. Mid-term direction: an
 * AST-based rule (ts-morph or eslint no-restricted-syntax) plus a gitleaks-style secret
 * scan in CI for defense in depth.
 */
const GET_KEY_CALL_PATTERN = /(?:^|[^A-Za-z0-9_$])getKey\s*\(/;
const GET_KEY_PROPERTY_REF_PATTERN = /\.getKey\b/;
const GET_KEY_STRING_INDEX_PATTERN = /\[\s*["'`]getKey["'`]\s*\]/;
const GET_KEY_ALLOWED_DIRS = [
  "packages/app/src/key-vault/",
  "packages/app/src/api-client/",
];

export function checkGetKeyOnlyInAuthorizedCallers(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/app/src/")) continue;
    if (GET_KEY_ALLOWED_DIRS.some((dir) => file.path.startsWith(dir))) continue;
    const scanned = stripComments(file.content);
    const shapes: string[] = [];
    if (GET_KEY_CALL_PATTERN.test(scanned)) shapes.push("call");
    if (GET_KEY_PROPERTY_REF_PATTERN.test(scanned)) shapes.push("property reference");
    if (GET_KEY_STRING_INDEX_PATTERN.test(scanned)) shapes.push("string index");
    if (shapes.length > 0) {
      violations.push({
        file: file.path,
        rule: "get-key-only-in-authorized-callers",
        detail: `accesses getKey outside key-vault/api-client (${shapes.join(", ")})`,
      });
    }
  }
  return violations;
}

/** Shared test-file predicate for rules (f) and (h): test fixtures legitimately exercise the
 * restricted names/imports, and test code never ships in any platform bundle. */
function isTestFile(path: string): boolean {
  return /\.test\.tsx?$/.test(path) || path.includes("/test/") || path.includes("/e2e/");
}

/**
 * Rule (e): `@capacitor/*` and `@capacitor-community/*` may only be imported from the
 * capacitor platform adapter (packages/app/src/platform/capacitor/) and the native shell
 * (packages/shell/). Everything else — shared modules, UI, tests, the future desktop
 * package — must speak the platform-neutral mirrors in packages/app/src/platform/types.ts.
 * platform/detect.ts stays import-free by design (it reads the window.Capacitor global),
 * so it needs no allowance here.
 */
const CAPACITOR_IMPORT_PATTERN = /^@capacitor(?:-community)?\//;
const CAPACITOR_ALLOWED_DIRS = ["packages/app/src/platform/capacitor/", "packages/shell/"];

export function checkCapacitorOnlyInPlatform(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/")) continue;
    if (CAPACITOR_ALLOWED_DIRS.some((dir) => file.path.startsWith(dir))) continue;
    const scanned = stripComments(file.content);
    for (const specifier of extractImportSpecifiers(scanned)) {
      if (CAPACITOR_IMPORT_PATTERN.test(specifier)) {
        violations.push({
          file: file.path,
          rule: "capacitor-only-in-platform",
          detail: `imports "${specifier}" outside platform/capacitor and packages/shell`,
        });
      }
    }
  }
  return violations;
}

/**
 * Rule (f): the desktop bridge global name `jarvisDesktop` may only appear in the desktop
 * platform adapter (packages/app/src/platform/desktop/), the platform detector
 * (packages/app/src/platform/detect.ts — it must look for the bridge to detect Windows),
 * and the Electron preload (packages/desktop/src/preload*). Test files are exempt (fixtures
 * fake the bridge). This is an identifier scan, not an import scan — the bridge is a global,
 * so any other mention is a boundary leak.
 */
const DESKTOP_BRIDGE_IDENTIFIER_PATTERN = /\bjarvisDesktop\b/;
const DESKTOP_BRIDGE_ALLOWED = [
  "packages/app/src/platform/desktop/",
  "packages/app/src/platform/detect.ts",
  "packages/desktop/src/preload",
];

export function checkDesktopBridgeOnlyInPlatform(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/")) continue;
    if (DESKTOP_BRIDGE_ALLOWED.some((prefix) => file.path.startsWith(prefix))) continue;
    if (isTestFile(file.path)) continue;
    if (DESKTOP_BRIDGE_IDENTIFIER_PATTERN.test(stripComments(file.content))) {
      violations.push({
        file: file.path,
        rule: "desktop-bridge-only-in-platform",
        detail: "mentions the jarvisDesktop bridge outside platform/desktop, detect.ts and the preload",
      });
    }
  }
  return violations;
}

/**
 * Rule (g): packages/app/src/ must never import Node built-ins or electron — the renderer
 * bundle has to run identically in the browser, the Capacitor WebView and the Electron
 * renderer, so anything Node-flavoured belongs behind the preload bridge in packages/desktop.
 * Covers the bare name ("fs"), subpaths ("fs/promises") and the "node:" prefix form.
 * The ban list is the full Node built-in registry (node:module's builtinModules), not a
 * hand-picked subset — a hand-picked list silently under-protects (review-x01 MEDIUM).
 */
const NODE_BUILTIN_BASES = new Set([...builtinModules, "electron"]);

export function checkNoNodeBuiltinsInApp(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/app/src/")) continue;
    const scanned = stripComments(file.content);
    for (const specifier of extractImportSpecifiers(scanned)) {
      const withoutNodePrefix = specifier.startsWith("node:") ? specifier.slice(5) : specifier;
      const base = withoutNodePrefix.split("/")[0];
      const isNodePrefixed = specifier.startsWith("node:");
      if (NODE_BUILTIN_BASES.has(base) || isNodePrefixed) {
        violations.push({
          file: file.path,
          rule: "no-node-builtins-in-app",
          detail: `imports Node-only module "${specifier}" inside packages/app/src`,
        });
      }
    }
  }
  return violations;
}

/**
 * Rule (h): the platform adapter implementations (platform/web|capacitor|desktop/) may only
 * be imported by the composition exit point platform/index.ts (and by files inside the same
 * adapter directory, and tests). Feature modules must depend on platform/types only — that is
 * what keeps "which adapter am I on" a question only the composition root ever answers.
 */
const PLATFORM_IMPL_DIRS = [
  "packages/app/src/platform/web/",
  "packages/app/src/platform/capacitor/",
  "packages/app/src/platform/desktop/",
];
const PLATFORM_IMPL_ALLOWED_IMPORTERS = [
  "packages/app/src/platform/index.ts",
  "packages/app/src/platform/detect.ts",
];

function implDirOf(resolvedPath: string): string | null {
  for (const dir of PLATFORM_IMPL_DIRS) {
    if (resolvedPath.startsWith(dir) || `${resolvedPath}/` === dir || resolvedPath === dir.slice(0, -1)) {
      return dir;
    }
  }
  return null;
}

export function checkPlatformImplsOnlyFromComposition(files: SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!file.path.startsWith("packages/app/")) continue;
    if (PLATFORM_IMPL_ALLOWED_IMPORTERS.includes(file.path)) continue;
    if (implDirOf(file.path) !== null) continue; // adapter-internal imports are fine
    if (isTestFile(file.path)) continue;
    const scanned = stripComments(file.content);
    for (const specifier of extractImportSpecifiers(scanned)) {
      const resolved = specifier.startsWith(".") ? resolveRelative(file.path, specifier) : specifier;
      const dir = implDirOf(resolved);
      if (dir !== null) {
        violations.push({
          file: file.path,
          rule: "platform-impls-only-from-composition",
          detail: `imports platform adapter "${specifier}" (resolved: ${resolved}) outside platform/index.ts`,
        });
      }
    }
  }
  return violations;
}
