// X-02：@capacitor/filesystem 的「原生語意假件」。
//
// 白話：這個假件不是為了方便，而是為了把原生平台的兩個要命語意搬進單元測試——
// (1) rename 嚴格語意：目的地已存在就丟錯、不覆蓋（iOS／Android 真機的實際行為，
//     T-25 教訓的來源）；(2) 錯誤長相：原生層丟的是「訊息字串」型錯誤（例如
//     "File does not exist."），沒有 name==="NotFoundError" 也沒有 code——
//     capacitor 插頭的正規化層必須把它翻成 defaultIsFileNotFound 認得的形狀。
import type { CapacitorFilesystemLike } from "../../src/platform/capacitor/fs";
import type { FileInfo } from "../../src/platform/types";

interface FakeEntry {
  kind: "file" | "directory";
  data?: string;
  mtime: number;
}

function parentOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function nameOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

/** 建一個具原生語意的假 Filesystem 外掛（strict rename＋原生風格錯誤訊息）。 */
export function createCapacitorFsFake(): CapacitorFilesystemLike {
  const entries = new Map<string, FakeEntry>();

  function ensureParentDirs(path: string): void {
    let parent = parentOf(path);
    while (parent !== "") {
      const existing = entries.get(parent);
      if (existing?.kind === "file") throw new Error("Parent path is a file.");
      entries.set(parent, existing ?? { kind: "directory", mtime: Date.now() });
      parent = parentOf(parent);
    }
  }

  function requireEntry(path: string, message: string): FakeEntry {
    const entry = entries.get(path);
    if (!entry) throw new Error(message);
    return entry;
  }

  return {
    async writeFile(options) {
      if (options.recursive) ensureParentDirs(options.path);
      else if (parentOf(options.path) !== "" && entries.get(parentOf(options.path))?.kind !== "directory") {
        throw new Error("Parent directory of the file does not exist.");
      }
      if (typeof options.data !== "string") throw new Error("fake 只支援字串資料");
      entries.set(options.path, { kind: "file", data: options.data, mtime: Date.now() });
      return { uri: `fake://${options.path}` };
    },

    async rename(options) {
      const from = requireEntry(options.from, "File does not exist.");
      // 原生嚴格語意：目的地已存在 → 丟錯、不覆蓋。
      if (entries.has(options.to)) throw new Error("Destination of rename already exists.");
      ensureParentDirs(options.to);
      entries.set(options.to, { ...from, mtime: Date.now() });
      entries.delete(options.from);
    },

    async mkdir(options) {
      if (options.recursive) ensureParentDirs(`${options.path}/x`);
      entries.set(options.path, { kind: "directory", mtime: Date.now() });
    },

    async deleteFile(options) {
      const entry = requireEntry(options.path, "File does not exist.");
      if (entry.kind !== "file") throw new Error("Path is a directory.");
      entries.delete(options.path);
    },

    async readdir(options) {
      const dirEntry = requireEntry(options.path, "Directory does not exist.");
      if (dirEntry.kind !== "directory") throw new Error("Path is not a directory.");
      const prefix = `${options.path}/`;
      const files: FileInfo[] = [];
      for (const [path, entry] of entries) {
        if (!path.startsWith(prefix)) continue;
        if (path.slice(prefix.length).includes("/")) continue;
        files.push({
          name: nameOf(path),
          type: entry.kind,
          size: entry.data?.length ?? 0,
          mtime: entry.mtime,
          uri: `fake://${path}`,
        });
      }
      return { files };
    },

    async readFile(options) {
      const entry = requireEntry(options.path, "File does not exist.");
      if (entry.kind !== "file" || entry.data === undefined) throw new Error("File does not exist.");
      return { data: entry.data };
    },

    async stat(options) {
      const entry = requireEntry(options.path, "Entry does not exist.");
      return {
        type: entry.kind,
        size: entry.data?.length ?? 0,
        mtime: entry.mtime,
        uri: `fake://${options.path}`,
      };
    },
  };
}
