// capacitor 插頭：檔案系統轉接（X-02，規劃 §4.3）。
//
// 白話：@capacitor/filesystem 的選項與結果形狀跟 platform/types 的鏡像本來就一致
// （X-01 把常數釘死在 Capacitor 線上原值），所以這層幾乎是直通——唯一的實務工作是
// 「錯誤語意正規化」：原生層丟的「檔案不存在」錯誤訊息各平台長相不同（iOS 與 Android
// 的字串不一樣、也不一定有 code 欄位），合約要求呼叫端能用 defaultIsFileNotFound
// （查 name==="NotFoundError"｜code==="NOT_FOUND"）辨識，所以在這裡統一貼標。
// 真外掛的 import 不在本檔（守門規則 (e) 允許，但集中到 index.ts 邊緣更好測）——
// 本檔只吃一個結構相符的外掛物件，測試用假件即可全覆蓋。
import type {
  DeleteFileOptions,
  Directory,
  Encoding,
  JarvisFs,
  MkdirOptions,
  ReadFileResult,
  ReaddirResult,
  RenameOptions,
  StatResult,
  WriteFileOptions,
  WriteFileResult,
} from "../types";

/** @capacitor/filesystem 外掛的最小結構視圖（鏡像，僅列本 app 用到的七法）。 */
export interface CapacitorFilesystemLike {
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  rename(options: RenameOptions): Promise<void>;
  mkdir(options: MkdirOptions): Promise<void>;
  deleteFile(options: DeleteFileOptions): Promise<void>;
  readdir(options: { path: string; directory?: Directory }): Promise<ReaddirResult>;
  readFile(options: { path: string; directory?: Directory; encoding?: Encoding }): Promise<ReadFileResult>;
  stat(options: { path: string; directory?: Directory }): Promise<StatResult>;
}

// 原生層「找不到檔案／目錄」的已知訊息樣態（iOS 與 Android 的 Capacitor 官方外掛實作）。
// 對照來源：iOS 丟 "File does not exist"／"There is no file..."；Android 丟
// "File does not exist"／"Directory does not exist"；部分路徑帶 ENOENT。
const NOT_FOUND_MESSAGE_PATTERN = /does not exist|no such file|there is no (file|directory)|enoent|not found/i;

interface ErrorWithMeta extends Error {
  code?: string;
}

/** 把原生錯誤正規化成 defaultIsFileNotFound 認得的形狀；其餘錯誤原樣重丟（不吞錯）。 */
function normalizeNotFound(err: unknown): never {
  if (err instanceof Error && NOT_FOUND_MESSAGE_PATTERN.test(err.message)) {
    const wrapped: ErrorWithMeta = new Error(err.message);
    wrapped.name = "NotFoundError";
    wrapped.code = "NOT_FOUND";
    wrapped.cause = err;
    throw wrapped;
  }
  throw err;
}

/** 以結構相符的 Capacitor Filesystem 外掛實作 JarvisFs 七法。 */
export function createCapacitorFs(plugin: CapacitorFilesystemLike): JarvisFs {
  return {
    writeFile: (options) => plugin.writeFile(options),
    rename: (options) => plugin.rename(options),
    mkdir: (options) => plugin.mkdir(options),
    deleteFile: (options) => plugin.deleteFile(options).catch(normalizeNotFound),
    readdir: (options) => plugin.readdir(options).catch(normalizeNotFound),
    readFile: (options) => plugin.readFile(options).catch(normalizeNotFound),
    stat: (options) => plugin.stat(options).catch(normalizeNotFound),
  };
}
