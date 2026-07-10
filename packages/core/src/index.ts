// Package entry point. Re-exports scaffold markers only; each module gains real exports as its
// owning task (see file-level comments) lands.
export * from "./router";
export * from "./stageGuide";
export * from "./challengeGate";
export * from "./sanitize";
export * from "./validate";
export * from "./engine/index";
export * from "./dossier/index";
