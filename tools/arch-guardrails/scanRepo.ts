// Disk-reading adapter for the architecture guardrail rules (rules.ts). Kept separate from the
// rule functions themselves so the rules stay pure and unit-testable without touching the
// filesystem; only the integration checks (rules.test.ts) call scanRepo() against real source.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { SourceFile } from "./rules";

const IGNORED_DIRS = new Set(["node_modules", "dist", ".git"]);
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx"]);

function extname(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx === -1 ? "" : name.slice(idx);
}

/** Recursively reads all .ts/.tsx files under `${repoRoot}/${subDir}` into memory. */
export function scanRepo(repoRoot: string, subDir: string): SourceFile[] {
  const startDir = join(repoRoot, subDir);
  const files: SourceFile[] = [];

  walk(startDir);
  return files;

  function walk(dir: string): void {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // directory doesn't exist yet (e.g. package scaffolded but subfolder empty)
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry)) continue;
      const fullPath = join(dir, entry);
      const stats = statSync(fullPath);
      if (stats.isDirectory()) {
        walk(fullPath);
      } else if (SOURCE_EXTENSIONS.has(extname(entry))) {
        const relPath = relative(repoRoot, fullPath).split(sep).join("/");
        files.push({ path: relPath, content: readFileSync(fullPath, "utf-8") });
      }
    }
  }
}
