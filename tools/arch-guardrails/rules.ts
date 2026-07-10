// Architecture guardrails for the jarvis monorepo (see docs/devplan-app-v1/02-components.md §6).
//
// Three rules, three pure scanning functions. Each takes an in-memory file list (SourceFile[])
// so the rule logic itself stays a deterministic, easily-testable pure function; scanRepo.ts is
// the thin disk-reading adapter that feeds real files into these functions for the integration
// check against the actual source tree.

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
 * Still coarse-grained by design (a static text scan, not a real parser). TODO(T-20): once
 * KeyVault lands for real, add an explicit allow-list for the actual getKey() call sites and
 * have security-reviewer re-audit this whole module against the real implementation.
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
      for (const specifier of extractImportSpecifiers(scanned)) {
        if (KEY_STORAGE_IMPORT_PATTERN.test(specifier)) {
          violations.push({
            file: file.path,
            rule: "key-material-only-in-key-vault",
            detail: `imports secure-storage-like package "${specifier}"`,
          });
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
