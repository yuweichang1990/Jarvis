// DossierWriter 落盤轉接層（T-18，app 半）barrel。正典見 docs/devplan-app-v1/03-interfaces.md
// §3.8、02-components §3.7。core 純函式在 jarvis-core/src/dossier；本層只碰檔案系統。
export { createDossierWriter } from "./writer";
export type { DossierWriter } from "./writer";
export {
  DossierWriteError,
  type CommitInput,
  type DiagramArtifacts,
  type DossierWriterDeps,
  type FilesystemLike,
  type SceneArtifactSource,
} from "./types";
