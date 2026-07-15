// Package entry point. Re-exports scaffold markers only; each module gains real exports as its
// owning task (see file-level comments) lands.
export * from "./router";
export * from "./ambientStatus";
export * from "./stageGuide";
export * from "./challengeGate";
export * from "./sanitize";
export * from "./validate";
export * from "./engine/index";
// dossier：Card 與 DiagramEntry 的唯一宣告在 dossier/types.ts，engine 已將它們轉出，
// 若此處再 `export *` 會讓 barrel 對同名 export 撞名（TS2308）。故只顯式轉出 dossier 的
// 函式與其專屬型別，共用的 Card／DiagramEntry 交由 engine 那條線收攏。
export {
  CANONICAL_VERSION_NONCE,
  canonicalizeScene,
  renderArchitectureMd,
  renderGlossaryMd,
  renderIntentMd,
  renderReadme,
  validatePlan,
} from "./dossier/index";
export type {
  Amendment,
  Contradiction,
  Decision,
  DossierWritePlan,
  GlossaryItem,
  OpenChallenge,
} from "./dossier/index";
