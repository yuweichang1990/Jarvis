// 橋的檔案面核心（X-03）：純邏輯、I/O 可注入——單元測試餵記憶體假件，主行程餵真 Node fs。
// 語意承諾（與 packages/app 的 fs port 合約一致）：
//   - rename 一律嚴格：目的地存在即 EEXIST，橋絕不以 rename 覆蓋（上游落盤層本來就
//     「先刪目的地再改名」，嚴格語意是它的假設，不是它的阻礙）。
//   - 讀不到 → NOT_FOUND（app 配接器翻成 NotFoundError，對齊 defaultIsFileNotFound）。
//   - 每個會動到檔案的操作都過兩層 O-1 檢查：normalizeRelPath（防逃逸）＋
//     O1Policy.assertMayReplace（防覆寫使用者既有檔案）。
import {
  BRIDGE_DIRECTORY_DOCUMENTS,
  bridgeFail,
  bridgeOk,
  type BridgeFsApi,
  type BridgeResult,
} from "./protocol";
import { normalizeRelPath, PathEscapeError } from "./pathGuard";
import { O1ProtectedError, type O1Policy } from "./o1Policy";

/** 主行程要餵進來的最小 I/O 面（絕對路徑層；rel→abs 由本核心組）。 */
export interface BridgeIoLike {
  exists(abs: string): Promise<"file" | "directory" | null>;
  /** 此絕對路徑本身是否為符號連結或 junction（reparse point）；用 lstat 判定、不跟隨連結。 */
  isReparsePoint(abs: string): Promise<boolean>;
  readFileUtf8(abs: string): Promise<string>;
  readFileBase64(abs: string): Promise<string>;
  writeFileUtf8(abs: string, data: string): Promise<void>;
  writeFileBytes(abs: string, data: Uint8Array): Promise<void>;
  mkdirp(abs: string): Promise<void>;
  removeFile(abs: string): Promise<void>;
  /** 目的地不存在時的單純改名（核心已先檢查過目的地）。 */
  rename(absFrom: string, absTo: string): Promise<void>;
  readdir(abs: string): Promise<
    { name: string; type: "file" | "directory"; size: number; mtime: number; ctime?: number }[]
  >;
  stat(abs: string): Promise<{ type: "file" | "directory"; size: number; mtime: number; ctime?: number }>;
}

export interface BridgeFsCoreDeps {
  io: BridgeIoLike;
  /** jarvis 專屬子資料夾的絕對路徑（實際卷宗根，O-1 防線的邊界）。 */
  rootAbs: string;
  policy: O1Policy;
}

function toFailure(err: unknown): BridgeResult<never> {
  if (err instanceof PathEscapeError) return bridgeFail("PATH_ESCAPE", err.message);
  if (err instanceof O1ProtectedError) return bridgeFail("O1_PROTECTED", err.message);
  const message = err instanceof Error ? err.message : String(err);
  return bridgeFail("IO", message);
}

export function createBridgeFsCore(deps: BridgeFsCoreDeps): BridgeFsApi {
  const { io, rootAbs, policy } = deps;
  const abs = (rel: string): string => `${rootAbs}/${rel}`;

  // O-1 防逃逸深化（防 reparse point）：Windows 的 junction／symlink 會把「根之內的相對
  // 路徑」偷偷導到根外面，繞過 normalizeRelPath 的相對路徑檢查。逐段檢查 rel 從根往下、
  // 每個「已存在」的祖先是否為 reparse point，是就拒絕整個操作（PATH_ESCAPE）。
  // 已知殘餘（安全複審 LOW-4）：檢查與實際 I/O 之間有 TOCTOU 空窗，但要在該空窗把某段換成
  // 連結，攻擊者需已能以同一使用者身分執行任意程式——那前提下直接改檔即可，本檢查非最後防線
  // 而是縱深防禦；根本身是否為連結由 main.ts 的 initRoot 以 lstat 另行把關（MEDIUM-3）。
  async function assertNoReparse(rel: string): Promise<void> {
    const segs = rel.split("/");
    for (let i = 1; i <= segs.length; i += 1) {
      const ancestorAbs = abs(segs.slice(0, i).join("/"));
      if ((await io.exists(ancestorAbs)) === null) break; // 尚未存在的層不可能是既有連結
      if (await io.isReparsePoint(ancestorAbs)) {
        throw new PathEscapeError(rel, "路徑經過符號連結或 junction（reparse point），可能逃逸卷宗根");
      }
    }
  }

  function guardDirectory(directory?: string): void {
    if (directory !== undefined && directory !== BRIDGE_DIRECTORY_DOCUMENTS) {
      throw new UnsupportedDirectoryError(directory);
    }
  }

  async function run<T>(fn: () => Promise<BridgeResult<T>>): Promise<BridgeResult<T>> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof UnsupportedDirectoryError) return bridgeFail("UNSUPPORTED", err.message);
      return toFailure(err);
    }
  }

  return {
    writeFile: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        const rel = normalizeRelPath(payload.path);
        await assertNoReparse(rel);
        if ((await io.exists(abs(rel))) === "file") policy.assertMayReplace(rel);
        const parent = rel.split("/").slice(0, -1).join("/");
        if (parent !== "") {
          const parentState = await io.exists(abs(parent));
          if (parentState === null) {
            if (payload.recursive !== true) {
              return bridgeFail("IO", `父目錄不存在且未要求 recursive：${parent}`);
            }
            await io.mkdirp(abs(parent));
          }
        }
        if (typeof payload.data === "string") {
          if (payload.encoding === "utf8") await io.writeFileUtf8(abs(rel), payload.data);
          else await io.writeFileUtf8(abs(rel), payload.data); // 無編碼的字串照 utf8 落（與 browserFs 同構）
        } else {
          await io.writeFileBytes(abs(rel), payload.data);
        }
        policy.noteWritten(rel);
        return bridgeOk({ uri: abs(rel) });
      }),

    rename: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        guardDirectory(payload.toDirectory);
        const from = normalizeRelPath(payload.from);
        const to = normalizeRelPath(payload.to);
        await assertNoReparse(from);
        await assertNoReparse(to);
        if ((await io.exists(abs(from))) !== "file") {
          return bridgeFail("NOT_FOUND", `rename 來源不存在：${from}`);
        }
        if ((await io.exists(abs(to))) !== null) {
          return bridgeFail("EEXIST", `rename 目的地已存在（橋不以 rename 覆蓋）：${to}`);
        }
        policy.assertMayReplace(from); // rename 會搬走來源——來源若是受保護的既有檔，一樣拒絕
        await io.rename(abs(from), abs(to));
        policy.noteWritten(to);
        return bridgeOk(null);
      }),

    mkdir: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        const rel = normalizeRelPath(payload.path);
        await assertNoReparse(rel);
        await io.mkdirp(abs(rel));
        return bridgeOk(null);
      }),

    deleteFile: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        const rel = normalizeRelPath(payload.path);
        await assertNoReparse(rel);
        if ((await io.exists(abs(rel))) !== "file") {
          return bridgeFail("NOT_FOUND", `刪除目標不存在：${rel}`);
        }
        policy.assertMayReplace(rel);
        await io.removeFile(abs(rel));
        policy.noteWritten(rel); // 刪掉之後同場重建同名檔屬合法（兩階段落盤的日常）
        return bridgeOk(null);
      }),

    readdir: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        const rel = normalizeRelPath(payload.path);
        await assertNoReparse(rel);
        if ((await io.exists(abs(rel))) !== "directory") {
          return bridgeFail("NOT_FOUND", `目錄不存在：${rel}`);
        }
        const entries = await io.readdir(abs(rel));
        return bridgeOk({
          files: entries.map((e) => ({
            name: e.name,
            type: e.type,
            size: e.size,
            mtime: e.mtime,
            ...(e.ctime !== undefined ? { ctime: e.ctime } : {}),
            uri: `${abs(rel)}/${e.name}`,
          })),
        });
      }),

    readFile: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        const rel = normalizeRelPath(payload.path);
        await assertNoReparse(rel);
        if ((await io.exists(abs(rel))) !== "file") {
          return bridgeFail("NOT_FOUND", `檔案不存在：${rel}`);
        }
        const data =
          payload.encoding === "utf8" ? await io.readFileUtf8(abs(rel)) : await io.readFileBase64(abs(rel));
        return bridgeOk({ data });
      }),

    stat: (payload) =>
      run(async () => {
        guardDirectory(payload.directory);
        const rel = normalizeRelPath(payload.path);
        await assertNoReparse(rel);
        const state = await io.exists(abs(rel));
        if (state === null) return bridgeFail("NOT_FOUND", `路徑不存在：${rel}`);
        const s = await io.stat(abs(rel));
        return bridgeOk({
          type: s.type,
          size: s.size,
          mtime: s.mtime,
          ...(s.ctime !== undefined ? { ctime: s.ctime } : {}),
          uri: abs(rel),
        });
      }),
  };
}

class UnsupportedDirectoryError extends Error {
  constructor(directory: string) {
    super(`不支援的目錄代號：${JSON.stringify(directory)}（僅支援 ${BRIDGE_DIRECTORY_DOCUMENTS}）`);
    this.name = "UnsupportedDirectoryError";
  }
}
