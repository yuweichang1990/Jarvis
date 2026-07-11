// BridgeIoLike 的真 Node fs 實作（X-03）。橋核心只認這個最小介面；
// 單元測試用記憶體假件，主行程把這份真件餵進去。
import { promises as fs } from "node:fs";
import type { BridgeIoLike } from "./bridgeFs";

export function createNodeIo(): BridgeIoLike {
  return {
    async exists(abs) {
      try {
        const s = await fs.stat(abs);
        return s.isDirectory() ? "directory" : "file";
      } catch {
        return null;
      }
    },
    async isReparsePoint(abs) {
      try {
        // lstat 不跟隨連結：Windows 上 junction 與 symlink 都會回報 isSymbolicLink()===true。
        const s = await fs.lstat(abs);
        return s.isSymbolicLink();
      } catch {
        return false; // 不存在或讀不到就當作「非連結」；後續 exists 檢查會處理不存在
      }
    },
    readFileUtf8: (abs) => fs.readFile(abs, "utf8"),
    async readFileBase64(abs) {
      return (await fs.readFile(abs)).toString("base64");
    },
    writeFileUtf8: (abs, data) => fs.writeFile(abs, data, "utf8"),
    writeFileBytes: (abs, data) => fs.writeFile(abs, data),
    async mkdirp(abs) {
      await fs.mkdir(abs, { recursive: true });
    },
    removeFile: (abs) => fs.unlink(abs),
    rename: (from, to) => fs.rename(from, to),
    async readdir(abs) {
      const entries = await fs.readdir(abs, { withFileTypes: true });
      const out = [];
      for (const e of entries) {
        const s = await fs.stat(`${abs}/${e.name}`);
        out.push({
          name: e.name,
          type: e.isDirectory() ? ("directory" as const) : ("file" as const),
          size: s.size,
          mtime: s.mtimeMs,
          ctime: s.birthtimeMs,
        });
      }
      return out;
    },
    async stat(abs) {
      const s = await fs.stat(abs);
      return {
        type: s.isDirectory() ? "directory" : "file",
        size: s.size,
        mtime: s.mtimeMs,
        ctime: s.birthtimeMs,
      };
    },
  };
}

/** 開卷快照：列出根下所有既有檔案（POSIX 相對路徑），給 O-1 政策當保護清單。 */
export async function walkFilesRelative(rootAbs: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dirAbs: string, relPrefix: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true });
    } catch {
      return; // 根剛建立、還不存在子項
    }
    for (const e of entries) {
      const rel = relPrefix === "" ? e.name : `${relPrefix}/${e.name}`;
      if (e.isDirectory()) await walk(`${dirAbs}/${e.name}`, rel);
      else out.push(rel);
    }
  }
  await walk(rootAbs, "");
  return out;
}
