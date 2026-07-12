// .mmd 舊卷宗單向遷移（T-26）barrel。正典：docs/devplan-app-v1/04-data.md §6、
// 02-components §5 規則 6。決定性遷移腳本，不呼叫 AI、零花費、可離線。
//
// 組裝層（UI）接線要點：
//  1. 卷宗首開時讀 .design/diagrams.json，用 detectV1Entries(manifest) 判斷有沒有 v1
//     條目；有才提示「這份卷宗要轉入新格式，原始檔會原樣保留」，使用者點頭才呼叫 migrateDossier。
//  2. 注入 convert（MermaidConverter）的真件包 scene-bridge：對乾淨畫布 importMermaid
//     解析補鍵、await applySkeleton 上畫落定、讀回場景、exportScene("svg")；
//     每張圖獨立畫布，需瀏覽器 DOM（真轉換以 e2e 驗）。
//  3. 注入 fs 的真件是 Capacitor Filesystem。
export { migrateDossier } from "./migrateDossier";
export {
  detectV1Entries,
  parseManifest,
  serializeManifest,
  sceneFileForMmd,
  svgForMmd,
  upgradeEntry,
} from "./manifest";
export { writeAtomic } from "./atomicWrite";
export {
  MigrationError,
  type DeferredEntry,
  type MermaidConverter,
  type MigrationDeps,
  type MigrationFsLike,
  type MigrationResult,
  type PersistedEntry,
  type PersistedManifest,
  type V1Entry,
} from "./types";
