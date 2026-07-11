// DossierWriter 核心（core 半：驗證與渲染純函式）——直譯自 src/jarvis/scripts/dossier.py
// 的驗證與渲染邏輯，介面正典為 docs/devplan-app-v1/03-interfaces.md §3.8。
//
// 分工：core 半（本目錄）是純函式，可單元測試——validatePlan（吃寫入計畫吐錯誤清單，
// 空清單才准落盤）、renderIntentMd／renderArchitectureMd／renderReadme／renderGlossaryMd
// （吃驗證過的資料吐完整檔案內容）、canonicalizeScene（場景檔規範化序列化，04-data §5）。
// 真正碰檔案系統的落盤層（commitPlan）住 packages/app（Capacitor Filesystem），本目錄不碰 IO。
//
// 直譯 vs 改寫（完整 38 條對照表在交付報告）：
//  - 直譯（逐字一致）：intent.md 三類卡片區塊、矛盾區塊、howToVerify／doneLooksLike／
//    unresolvedFields 渲染；architecture.md 未回應／已回應質詰渲染；路徑逃逸（O-1）、
//    catalogId、approxNote、session schema、卡片、矛盾的驗證規則。
//  - 改寫（FR 要求形狀變更）：決策渲染改 FR-36 三段結構（背景／選項含被否／後果，原為
//    **title**：tradeoff）；README 加 FR-39 導讀段與最後更新日；diagrams 改形為 DiagramEntry
//    （sceneFile／exports，原為 file／mermaid），故圖檔驗證與 README 圖表列隨之改寫；新增
//    FR-42 限制條件節與 glossary.md、FR-38 amendments 變更註記。
export type {
  Amendment,
  Card,
  CatalogEntry,
  Contradiction,
  Decision,
  DiagramEntry,
  DossierWritePlan,
  GlossaryItem,
  OpenChallenge,
} from "./types";
export { validatePlan } from "./validatePlan";
export { willWriteIntent, willWriteArchitecture } from "./planScope";
export { renderIntentMd } from "./renderIntent";
export { renderArchitectureMd } from "./renderArchitecture";
export { renderReadme } from "./renderReadme";
export { renderGlossaryMd } from "./renderGlossary";
export { canonicalizeScene, CANONICAL_VERSION_NONCE } from "./canonicalScene";
