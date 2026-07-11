// 組裝層（T-25）：瀏覽器開發／e2e 用的記憶體檔案系統。
//
// 白話：真 iPad 上卷宗存 Capacitor Filesystem（App 文件沙盒）；在桌機瀏覽器開發
// 與 Playwright e2e 時沒有原生層，所以用一份記憶體假檔案系統同時滿足兩個介面——
// DossierWriter 要的「寫入面」（FilesystemLike）與 FileCabinet 要的「唯讀面」
// （FileCabinetFs）。寫進去的卷宗立刻能在檔案櫃看到，行為與真機同構。
// 注意：這是開發／測試載具，重新整理即消失；真機組裝走 @capacitor/filesystem 真件。
import type { FilesystemLike } from "../dossier-writer";
import type { FileCabinetFs } from "../ui";

function notFound(path: string): Error {
  const err = new Error(`not found: ${path}`);
  err.name = "NotFoundError"; // 與 FileCabinet 的 defaultIsFileNotFound 約定一致
  return err;
}

function normalize(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\//, "").replace(/\/$/, "");
}

export interface BrowserFs extends FilesystemLike, FileCabinetFs {
  /** e2e 種資料：直接放一個檔案（自動補目錄）。 */
  seed(path: string, data: string): void;
  /** e2e 刪檔（模擬外部刪除）。 */
  removeSync(path: string): void;
  /** e2e 競態測試：讓某個檔案的下一次讀取延遲 ms 毫秒。 */
  delayRead(path: string, ms: number): void;
  /** 目前所有檔案路徑（除錯用）。 */
  paths(): string[];
}

export interface BrowserFsOptions {
  /**
   * 嚴格 rename 語意：目的地已存在即丟錯（模擬「rename 不覆蓋」的平台——部分原生
   * 檔案系統實作不保證 POSIX 覆蓋語意）。預設關（覆蓋）。用途：把落盤層「先刪目的地
   * 再改名」的防禦寫法鎖進回歸測試——嚴格語意下也要綠，才不是假的過（T-25 審查 H）。
   */
  strictRename?: boolean;
}

export function createBrowserFs(options: BrowserFsOptions = {}): BrowserFs {
  const strictRename = options.strictRename === true;
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const readDelays = new Map<string, number>();

  function ensureParents(path: string): void {
    const parts = normalize(path).split("/");
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join("/"));
  }

  function childrenOf(path: string): { name: string; type: "file" | "directory" }[] {
    const base = normalize(path);
    const prefix = base === "" ? "" : `${base}/`;
    const seen = new Map<string, "file" | "directory">();
    for (const p of files.keys()) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const head = rest.split("/")[0];
      if (head === "") continue;
      seen.set(head, rest.includes("/") ? "directory" : "file");
    }
    for (const d of dirs) {
      if (!d.startsWith(prefix) || d === base) continue;
      const rest = d.slice(prefix.length);
      const head = rest.split("/")[0];
      if (head !== "" && !seen.has(head)) seen.set(head, "directory");
    }
    return [...seen.entries()].map(([name, type]) => ({ name, type }));
  }

  return {
    // ── DossierWriter 的寫入面（FilesystemLike） ──────────────────────────
    async writeFile(options) {
      const path = normalize(options.path);
      ensureParents(path);
      files.set(path, String(options.data));
      return { uri: path };
    },
    async rename(opts) {
      const from = normalize(opts.from);
      const to = normalize(opts.to);
      if (!files.has(from)) throw notFound(from);
      if (strictRename && files.has(to)) {
        const err = new Error(`rename target exists: ${to}`);
        err.name = "RenameTargetExistsError";
        throw err;
      }
      ensureParents(to);
      files.set(to, files.get(from) as string);
      files.delete(from);
    },
    async mkdir(options) {
      ensureParents(`${normalize(options.path)}/x`);
      dirs.add(normalize(options.path));
    },
    async deleteFile(options) {
      const path = normalize(options.path);
      if (!files.has(path)) throw notFound(path);
      files.delete(path);
    },

    // ── FileCabinet 的唯讀面（FileCabinetFs） ────────────────────────────
    async readdir(options) {
      const base = normalize(options.path);
      if (base !== "" && !dirs.has(base) && ![...files.keys()].some((p) => p.startsWith(`${base}/`))) {
        throw notFound(base);
      }
      const entries = childrenOf(base).map(({ name, type }) => ({
        name,
        type,
        size: 0,
        ctime: 0,
        mtime: 0,
        uri: `${base}/${name}`,
      }));
      return { files: entries } as unknown as Awaited<ReturnType<FileCabinetFs["readdir"]>>;
    },
    async readFile(options) {
      const path = normalize(options.path);
      const delay = readDelays.get(path);
      if (delay !== undefined) {
        readDelays.delete(path);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      if (!files.has(path)) throw notFound(path);
      return { data: files.get(path) as string };
    },
    async stat(options) {
      const path = normalize(options.path);
      if (files.has(path)) {
        return { type: "file", size: 0, ctime: 0, mtime: 0, uri: path } as unknown as Awaited<
          ReturnType<FileCabinetFs["stat"]>
        >;
      }
      if (dirs.has(path)) {
        return { type: "directory", size: 0, ctime: 0, mtime: 0, uri: path } as unknown as Awaited<
          ReturnType<FileCabinetFs["stat"]>
        >;
      }
      throw notFound(path);
    },

    // ── e2e 種子與競態工具 ────────────────────────────────────────────────
    seed(path, data) {
      const p = normalize(path);
      ensureParents(p);
      files.set(p, data);
    },
    removeSync(path) {
      files.delete(normalize(path));
    },
    delayRead(path, ms) {
      readDelays.set(normalize(path), ms);
    },
    paths() {
      return [...files.keys()].sort();
    },
  };
}
