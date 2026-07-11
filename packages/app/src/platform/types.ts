// 平台移植層的中立型別與常數（X-01，規劃 §4.1–4.3）。
//
// 白話：這一檔是「插座規格書」。功能模組（dossier-writer、migration、ui、voice、
// key-vault）只准 import 這裡的型別，不准 import 任何平台實作（守門規則 (h)）；
// 這裡也不 import 任何 @capacitor/*（守門規則 (e)）——所有形狀都是 Capacitor 的
// 手抄鏡像（比照 voice 的 CapacitorSpeechPluginLike 先例），常數釘死採 Capacitor
// 線上字串原值，讓 capacitor 插頭的翻譯層歸零。
import type { JarvisPlatform } from "./detect";

export type { JarvisPlatform } from "./detect";

// ── 檔案系統：目錄與編碼常數（鏡像 Capacitor Directory.Documents / Encoding.UTF8 的線上值） ──

export const JARVIS_DIRECTORY_DOCUMENTS = "DOCUMENTS";
export type Directory = typeof JARVIS_DIRECTORY_DOCUMENTS;

export const JARVIS_ENCODING_UTF8 = "utf8";
export type Encoding = typeof JARVIS_ENCODING_UTF8;

// ── 檔案系統：選項與結果形狀（鏡像 @capacitor/filesystem，只列本 app 用到的欄位） ──

export interface WriteFileOptions {
  path: string;
  data: string | Blob;
  directory?: Directory;
  encoding?: Encoding;
  recursive?: boolean;
}

export interface WriteFileResult {
  uri: string;
}

export interface RenameOptions {
  from: string;
  to: string;
  directory?: Directory;
  toDirectory?: Directory;
}

export interface MkdirOptions {
  path: string;
  directory?: Directory;
  recursive?: boolean;
}

export interface DeleteFileOptions {
  path: string;
  directory?: Directory;
}

export interface FileInfo {
  name: string;
  type: "file" | "directory";
  size: number;
  ctime?: number;
  mtime: number;
  uri: string;
}

export interface ReaddirResult {
  files: FileInfo[];
}

export interface ReadFileResult {
  data: string | Blob;
}

export interface StatResult {
  type: "file" | "directory";
  size: number;
  ctime?: number;
  mtime: number;
  uri: string;
}

/**
 * 三面合一的檔案系統插頭（規劃 §4.3）：DossierWriter 的寫入面（writeFile／rename／
 * mkdir／deleteFile）＋FileCabinet 的唯讀面（readdir／readFile／stat）＝遷移面的聯集。
 * 每個平台交一份實作：web=browserFs、iOS/Android=@capacitor/filesystem 轉接、
 * Windows=Electron 橋轉接。合約測試（test/platform/fsPortContract.ts）對任何實作可跑。
 */
export interface JarvisFs {
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  rename(options: RenameOptions): Promise<void>;
  mkdir(options: MkdirOptions): Promise<void>;
  deleteFile(options: DeleteFileOptions): Promise<void>;
  readdir(options: { path: string; directory?: Directory }): Promise<ReaddirResult>;
  readFile(options: { path: string; directory?: Directory; encoding?: Encoding }): Promise<ReadFileResult>;
  stat(options: { path: string; directory?: Directory }): Promise<StatResult>;
}

// ── 分享（鏡像 @capacitor/share，只列 FileCabinet 用到的欄位） ──

export interface CanShareResult {
  value: boolean;
}

export interface ShareOptions {
  title?: string;
  text?: string;
  url?: string;
  files?: string[];
  dialogTitle?: string;
}

export interface ShareResult {
  activityType?: string;
}

// ── 金鑰儲存（結構等同 key-vault/types.ts 的 KeyStorage；平台層不 import 功能模組） ──

export interface KeyStorageLike {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
  remove(): Promise<void>;
}

// ── 語音外掛（結構等同 voice/adapters.ts 的 CapacitorSpeechPluginLike；同上不互 import） ──

export interface SpeechPluginLike {
  available(): Promise<{ available: boolean }>;
  start(options?: {
    language?: string;
    partialResults?: boolean;
    popup?: boolean;
  }): Promise<{ matches?: string[] }>;
  stop(): Promise<void>;
  checkPermissions(): Promise<{ speechRecognition: string }>;
  requestPermissions(): Promise<{ speechRecognition: string }>;
  addListener(
    eventName: "partialResults",
    listenerFunc: (data: { matches: string[] }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: "listeningState",
    listenerFunc: (data: { status: "started" | "stopped" }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  removeAllListeners(): Promise<void>;
}

// ── 分享插頭（形狀與 ui/FileCabinetTypes 的 SharePort 一致；那邊型別來源會搬到這裡） ──

export interface SharePortLike {
  canShare(): Promise<CanShareResult>;
  share(options: ShareOptions): Promise<ShareResult>;
}

// ── 能力表與服務集（規劃 §4.1、§4.9） ──

/** 各平台能力對照（§4.9）：UI 話術的單一依據，X-04 據此決定顯示什麼。 */
export interface PlatformCaps {
  /** 卷宗落真檔案（false＝記憶體假件，重開就消失）。 */
  realFileSystem: boolean;
  /** 金鑰進系統級保險箱（Keychain／Keystore／DPAPI）。 */
  secureKeyStore: boolean;
  /** 原生語音外掛可用（web 的 Web Speech 屬執行期偵測，不算在此旗標）。 */
  nativeVoice: boolean;
  /** 系統分享面板（Share sheet）。 */
  share: boolean;
  /** 在檔案總管顯示卷宗資料夾（Windows 桌面殼）。 */
  revealInFolder: boolean;
}

/** 組裝點唯一要拿的東西：一個平台交出的全部插頭與能力表（規劃 §4.1）。 */
export interface PlatformServices {
  platform: JarvisPlatform;
  fs: JarvisFs;
  keyStorage: KeyStorageLike;
  /** 原生語音外掛（iOS／Android 才有）。 */
  speechPlugin: SpeechPluginLike | null;
  /** Web Speech 的來源 window（web 才給；原生與桌面殼皆 null）。 */
  speechWindow: Window | null;
  /** 系統分享（capacitor 平台才有）。 */
  share: SharePortLike | null;
  /** 在檔案總管顯示（Windows 桌面殼才有）。 */
  revealInFolder: ((path: string) => Promise<void>) | null;
  caps: PlatformCaps;
}
