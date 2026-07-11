// 橋協定（X-03）：preload 白名單橋與主行程之間、以及 app 配接器與橋之間共用的
// 資料形狀。白話：跨 contextBridge 丟真正的 Error 物件會被序列化成只剩 message，
// 錯誤的 name／code 全部遺失——所以橋一律回「結果物件」（成功帶值、失敗帶錯誤碼），
// 由 app 側配接器把錯誤碼翻譯回功能模組認得的錯誤形狀（例如 NotFoundError）。
// 本檔是純型別與常數，零依賴、零 electron。

export type BridgeErrorCode =
  | "NOT_FOUND" // 檔案或目錄不存在（對應 FileCabinet 的 defaultIsFileNotFound 約定）
  | "EEXIST" // rename 目的地已存在（嚴格語意：橋絕不以 rename 覆蓋）
  | "PATH_ESCAPE" // 路徑逃逸（絕對路徑、磁碟機字母、UNC、.. 段）——O-1 第一層防線
  | "O1_PROTECTED" // 既有非 jarvis 產出檔案，拒刪拒覆寫——O-1 第二層防線
  | "UNSUPPORTED" // 不支援的參數（例如未知的 directory 代號）——fail-closed
  | "ENCRYPTION_UNAVAILABLE" // safeStorage 不可用時拒存金鑰（絕不落明文）
  | "IO"; // 其他底層 I/O 錯誤，message 帶原因

export interface BridgeFailure {
  ok: false;
  code: BridgeErrorCode;
  message: string;
}

export interface BridgeSuccess<T> {
  ok: true;
  value: T;
}

export type BridgeResult<T> = BridgeSuccess<T> | BridgeFailure;

export function bridgeOk<T>(value: T): BridgeSuccess<T> {
  return { ok: true, value };
}

export function bridgeFail(code: BridgeErrorCode, message: string): BridgeFailure {
  return { ok: false, code, message };
}

// ── 檔案面 payload／結果形狀（鏡像 packages/app 的 platform/types.ts，跨套件不互 import） ──

/** 唯一支援的目錄代號（Capacitor Directory.Documents 的線上值；其餘代號一律 UNSUPPORTED）。 */
export const BRIDGE_DIRECTORY_DOCUMENTS = "DOCUMENTS";

export interface BridgeWritePayload {
  path: string;
  /** utf8 文字直接給字串；二進位（Blob 轉來）給 Uint8Array（structured clone 可攜）。 */
  data: string | Uint8Array;
  directory?: string;
  encoding?: string;
  recursive?: boolean;
}

export interface BridgeFileInfo {
  name: string;
  type: "file" | "directory";
  size: number;
  ctime?: number;
  mtime: number;
  uri: string;
}

export interface BridgeStat {
  type: "file" | "directory";
  size: number;
  ctime?: number;
  mtime: number;
  uri: string;
}

/** 橋的檔案面：七法，全部回 BridgeResult（不丟例外過橋）。 */
export interface BridgeFsApi {
  writeFile(payload: BridgeWritePayload): Promise<BridgeResult<{ uri: string }>>;
  rename(payload: {
    from: string;
    to: string;
    directory?: string;
    toDirectory?: string;
  }): Promise<BridgeResult<null>>;
  mkdir(payload: { path: string; directory?: string; recursive?: boolean }): Promise<BridgeResult<null>>;
  deleteFile(payload: { path: string; directory?: string }): Promise<BridgeResult<null>>;
  readdir(payload: { path: string; directory?: string }): Promise<BridgeResult<{ files: BridgeFileInfo[] }>>;
  readFile(payload: {
    path: string;
    directory?: string;
    encoding?: string;
  }): Promise<BridgeResult<{ data: string }>>;
  stat(payload: { path: string; directory?: string }): Promise<BridgeResult<BridgeStat>>;
}

/** 橋的金鑰面：三法（底層 safeStorage／DPAPI）。 */
export interface BridgeSecureStoreApi {
  load(): Promise<BridgeResult<string | null>>;
  save(value: string): Promise<BridgeResult<null>>;
  remove(): Promise<BridgeResult<null>>;
}
