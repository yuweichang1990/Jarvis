// SceneBridge scaffold (T-03). This is the ONLY module in packages/app allowed to import
// Excalidraw APIs (enforced by tools/arch-guardrails, rule b). Real implementation (importMermaid,
// applySkeleton, readScene, diffScene, exportScene) lands in T-17.
export const SCENE_BRIDGE_SCAFFOLD = true;
