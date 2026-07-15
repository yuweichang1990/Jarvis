// .mmd 舊卷宗單向遷移的注入型別（T-26）。正典：docs/devplan-app-v1/04-data.md §6、
// 02-components §5 規則 6。整個模組是決定性腳本——不呼叫 AI、零花費、可離線：把 v1
// 卷宗（圖真相是 Mermaid 文字）第一次在 app 打開時轉成 v2（圖真相是場景 JSON），
// 且轉的過程壞掉也不弄髒原檔（O-1）。
//
// 為什麼要注入而不直接呼叫：真 mermaid 解析需要瀏覽器 DOM（比照 T-17），所以「把 .mmd
// 轉成場景與 SVG」這件事包成一個注入的 convert 函式——單元層給假件、真件由組裝層接
// scene-bridge（importMermaid 解析補鍵 → await applySkeleton 上畫 → 讀場景 → exportScene；
// 2026-07-12 起 importMermaid 只解析不上畫，上畫走 applySkeleton 單一路徑）。檔案系統同理以假件可測。
//
// mermaidDraft 顯式欄位（D6，2026-07-15 收斂原 T-26 掛帳）：遷移升級條目時把原 .mmd
// 路徑寫進 mermaidDraft 欄位（04-data §6.2「原 .mmd 路徑記入 mermaidDraft」自此為顯式
// 落盤，不再只靠「同 basename 的 .mmd 檔保留於磁碟」的隱含慣例）。欄位選填、向後相容：
// 舊 manifest 沒有此欄位照樣可讀，讀取端（FileCabinet）無欄位時回退同 basename 慣例。
// 欄位值必須過與鍵同級的正典路徑防線（safeMmdFile），不合規 fail-closed 整批中止。
import type {
  DeleteFileOptions,
  Directory,
  Encoding,
  RenameOptions,
  WriteFileOptions,
  WriteFileResult,
} from "../platform/types";
import type { CatalogEntry } from "jarvis-core/src/dossier";

/**
 * Capacitor Filesystem 的最小注入面：遷移要「讀」（manifest 與 .mmd）、「查存在」
 * （可重入跳過判斷）、以及兩階段寫入的「寫暫存、改名、刪除」。真件 Filesystem 結構相容。
 */
export interface MigrationFsLike {
  readFile(options: { path: string; directory?: Directory; encoding?: Encoding }): Promise<{ data: string | Blob }>;
  stat(options: { path: string; directory?: Directory }): Promise<{ type?: string; size?: number }>;
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  rename(options: RenameOptions): Promise<void>;
  deleteFile(options: DeleteFileOptions): Promise<void>;
}

/**
 * 把一張 Mermaid 圖轉入畫布並交出「規範化前的場景 JSON」與「重出的 SVG」的注入邊界。
 * 真件（組裝層）：對一塊乾淨畫布呼叫 scene-bridge 的 importMermaid(mmd, {catalogId})
 * 取得補鍵後的骨架（只解析、不上畫），await applySkeleton(骨架, "draft") 上畫落定後，
 * 讀回場景元素組成完整場景，再 exportScene("svg")；每張圖要在獨立畫布上轉，彼此不疊。
 */
export type MermaidConverter = (input: {
  mmd: string;
  catalogId: string;
}) => Promise<{ scene: unknown; svg: string }>;

/** diagrams.json 落盤形狀的一條值（鍵是相對路徑：v1 為 .mmd、v2 為 .scene.json）。 */
export interface PersistedEntry {
  catalogId: string;
  name: string;
  approxNote: string | null;
  /** AI 草稿留檔（原 .mmd）的卷宗內正典相對路徑；選填，舊 manifest 沒有此欄位（D6）。 */
  mermaidDraft?: string;
}

/** diagrams.json 整份（與 dossier-writer 落盤格式一致：鍵→值）。 */
export type PersistedManifest = Record<string, PersistedEntry>;

/** 偵測出的一條尚未遷移的 v1 條目（鍵為 .mmd）。 */
export interface V1Entry {
  key: string; // .mmd 相對路徑
  catalogId: string;
  name: string;
  approxNote: string | null;
}

/** 非原生圖型：原地不動，列「待對談中重畫」。 */
export interface DeferredEntry {
  key: string; // 仍為 .mmd 相對路徑
  catalogId: string;
  mermaidType: string | null; // catalog 查得的圖型（查無為 null）
  reason: string; // 白話原因
}

/** 遷移入口所需的依賴。root 是卷宗根（沙盒內相對路徑）。 */
export interface MigrationDeps {
  root: string;
  fs: MigrationFsLike;
  catalog: CatalogEntry[];
  convert: MermaidConverter;
  directory?: Directory;
}

/** 一次遷移的結果摘要（決定性：三個清單皆依相對路徑排序）。 */
export interface MigrationResult {
  migrated: string[]; // 本次新轉入的場景檔相對路徑
  skipped: string[]; // 已是 v2 且場景檔存在，本次跳過（可重入）
  deferred: DeferredEntry[]; // 非原生，待對談中重畫
}

/** 遷移被拒或寫入失敗（fail-closed，不留半成品）。訊息說明原因。 */
export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationError";
  }
}
