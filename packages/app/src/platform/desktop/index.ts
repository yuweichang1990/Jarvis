// desktop 插頭（Windows，X-03）：把 Electron preload 暴露的白名單橋翻譯成
// PlatformServices。橋的協定是「結果物件」（成功帶值、失敗帶錯誤碼）——因為錯誤
// 物件過不了 contextBridge（只剩 message）；本檔負責把錯誤碼翻回功能模組認得的
// 錯誤形狀（NOT_FOUND → name="NotFoundError"，對齊 FileCabinet 的 defaultIsFileNotFound）。
// 橋的形狀是 packages/desktop/src/protocol.ts 的手抄鏡像（跨套件不互 import，同 types.ts 慣例）。
import type {
  JarvisFs,
  KeyStorageLike,
  PlatformCaps,
  PlatformServices,
  ReadFileResult,
} from "../types";

interface BridgeFailureLike {
  ok: false;
  code: string;
  message: string;
}

type BridgeResultLike<T> = { ok: true; value: T } | BridgeFailureLike;

interface DesktopBridgeLike {
  platform: string;
  fs: {
    writeFile(payload: unknown): Promise<BridgeResultLike<{ uri: string }>>;
    rename(payload: unknown): Promise<BridgeResultLike<null>>;
    mkdir(payload: unknown): Promise<BridgeResultLike<null>>;
    deleteFile(payload: unknown): Promise<BridgeResultLike<null>>;
    readdir(payload: unknown): Promise<BridgeResultLike<{ files: unknown[] }>>;
    readFile(payload: unknown): Promise<BridgeResultLike<{ data: string }>>;
    stat(payload: unknown): Promise<BridgeResultLike<unknown>>;
  };
  secureStore: {
    load(): Promise<BridgeResultLike<string | null>>;
    save(value: string): Promise<BridgeResultLike<null>>;
    remove(): Promise<BridgeResultLike<null>>;
  };
  pickFolder(): Promise<BridgeResultLike<string | null>>;
  revealInFolder(rel: string): Promise<BridgeResultLike<null>>;
}

/** 錯誤碼 → 功能模組認得的錯誤形狀。 */
function toError(failure: BridgeFailureLike): Error {
  const err = new Error(failure.message) as Error & { code: string };
  err.code = failure.code;
  if (failure.code === "NOT_FOUND") err.name = "NotFoundError";
  return err;
}

function unwrap<T>(result: BridgeResultLike<T>): T {
  if (result.ok) return result.value;
  throw toError(result);
}

async function call<T>(promise: Promise<BridgeResultLike<T>>): Promise<T> {
  return unwrap(await promise);
}

/** Blob 過不了 IPC 的 structured clone——先轉 Uint8Array 再過橋。 */
async function normalizeWriteData(data: string | Blob): Promise<string | Uint8Array> {
  if (typeof data === "string") return data;
  return new Uint8Array(await data.arrayBuffer());
}

const DESKTOP_CAPS: PlatformCaps = {
  realFileSystem: true,
  secureKeyStore: true, // safeStorage／DPAPI
  nativeVoice: false, // Electron 無語音後端——誠實降級為打字輸入（規劃 §4.5）
  share: false,
  revealInFolder: true,
};

function readBridge(): DesktopBridgeLike {
  const bridge = (globalThis as { jarvisDesktop?: DesktopBridgeLike }).jarvisDesktop;
  if (bridge === undefined || bridge === null) {
    throw new Error("desktop 插頭啟動失敗：找不到桌面橋（preload 未注入）。fail-closed，不以假件裝正常。");
  }
  return bridge;
}

/** bridge 參數僅供測試注入假橋；生產一律讀 preload 注入的全域。 */
export function createDesktopPlatformServices(bridge?: DesktopBridgeLike): PlatformServices {
  const b = bridge ?? readBridge();

  const fs: JarvisFs = {
    async writeFile(options) {
      const data = await normalizeWriteData(options.data);
      return call(b.fs.writeFile({ ...options, data }));
    },
    async rename(options) {
      await call(b.fs.rename(options));
    },
    async mkdir(options) {
      await call(b.fs.mkdir(options));
    },
    async deleteFile(options) {
      await call(b.fs.deleteFile(options));
    },
    readdir: (options) => call(b.fs.readdir(options)) as Promise<{ files: never[] }>,
    readFile: (options) => call(b.fs.readFile(options)) as Promise<ReadFileResult>,
    stat: (options) => call(b.fs.stat(options)) as ReturnType<JarvisFs["stat"]>,
  };

  const keyStorage: KeyStorageLike = {
    load: () => call(b.secureStore.load()),
    save: (value) => call(b.secureStore.save(value)).then(() => undefined),
    remove: () => call(b.secureStore.remove()).then(() => undefined),
  };

  return {
    platform: "windows",
    fs,
    keyStorage,
    speechPlugin: null,
    speechWindow: null, // Windows 不掛 Web Speech（Electron 無後端），語音按鈕自然隱藏
    share: null,
    revealInFolder: (rel: string) => call(b.revealInFolder(rel)).then(() => undefined),
    caps: DESKTOP_CAPS,
  };
}
