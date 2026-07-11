// DossierWriter 落盤轉接層的注入型別（T-18）。core 純函式（驗證與渲染）住 packages/core；
// 這裡是碰檔案系統的 app 半，只寫 app 文件沙盒（O-1）。三個注入面讓落盤可單元測試、
// 且 core 不必知道 Capacitor、app 不必 import scene-bridge 實作。
import type {
  DeleteFileOptions,
  Directory,
  MkdirOptions,
  RenameOptions,
  WriteFileOptions,
  WriteFileResult,
} from "../platform/types";
import type { CatalogEntry, DiagramEntry, DossierWritePlan } from "jarvis-core/src/dossier";

/** 檔案系統的最小注入面（型別來源＝platform/types 的 Capacitor 鏡像；測試給假件）。 */
export interface FilesystemLike {
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  rename(options: RenameOptions): Promise<void>;
  mkdir(options: MkdirOptions): Promise<void>;
  deleteFile(options: DeleteFileOptions): Promise<void>;
}

/** 一張圖的匯出物；由 SceneBridge 提供（本層不自產圖、不 import scene-bridge 實作）。 */
export interface DiagramArtifacts {
  scene: unknown; // 完整 Excalidraw 場景 JSON，落盤前經 canonicalizeScene 規範化序列化
  svg: string; // SVG 文字（exports.svg）
  png?: string; // 選配 PNG（base64；分享時才產）
}

/** 向 SceneBridge 要匯出物的注入介面（DiagramEntry 是 key）。 */
export interface SceneArtifactSource {
  artifactsFor(entry: DiagramEntry): Promise<DiagramArtifacts>;
}

/** 建立寫入器所需的依賴。root 是卷宗根（沙盒內相對路徑），now 供 FR-39 最後更新日。 */
export interface DossierWriterDeps {
  root: string;
  fs: FilesystemLike;
  sceneSource: SceneArtifactSource;
  catalog: CatalogEntry[];
  directory?: Directory;
  now?: () => string;
}

/**
 * commitPlan 的入參：DossierWritePlan 去掉 dossierRoot（落盤根由 deps.root 決定，
 * 與引擎傳來的最小計畫相容——引擎的 EngineDossierPlan 不帶 dossierRoot）。
 */
export type CommitInput = Omit<DossierWritePlan, "dossierRoot"> & { dossierRoot?: string };

/** 落盤被拒或寫入失敗；訊息說明原因（驗證錯誤、IO 失敗）。fail-closed 不留半成品。 */
export class DossierWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DossierWriteError";
  }
}
