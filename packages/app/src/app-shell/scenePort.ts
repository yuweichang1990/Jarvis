// 組裝層（T-25）：把 scene-bridge facade 接成引擎的 ScenePort 與
// DossierWriter 的 SceneArtifactSource。引擎與寫入器都不 import Excalidraw——
// 一切經 scene-bridge（架構圈禁規則 b 的收口不變）。
import type { EngineDeps } from "jarvis-core/src/engine";
import * as bridge from "../scene-bridge";
import type { SceneArtifactSource } from "../dossier-writer";

type ScenePort = EngineDeps["scene"];

export function createScenePort(): ScenePort {
  return {
    async importMermaid(mmd) {
      return bridge.importMermaid(mmd);
    },
    applySkeleton(sk, mode) {
      // 引擎給的骨架已過 skeleton-draft schema 驗證；一次到位套用。
      // 已知偏差（回報主 agent）：05-flows §3.b 的分批上畫節奏（150–250ms）需要
      // ScenePort 契約改成「可等待的非同步」才能接 useBatchDrawing——引擎目前在
      // applySkeleton 之後同輪就落盤匯出，分批中途匯出會存到半張圖。誠實取捨：
      // 先保「卷宗匯出的是完整圖」，節奏動畫列入 ScenePort 契約調整的後續項。
      bridge.applySkeleton(sk as Parameters<typeof bridge.applySkeleton>[0], mode);
    },
    readScene() {
      return bridge.readScene() as ReturnType<ScenePort["readScene"]>;
    },
    diffScene(prev, curr) {
      return bridge.diffScene(
        prev as Parameters<typeof bridge.diffScene>[0],
        curr as Parameters<typeof bridge.diffScene>[1],
      ) as ReturnType<ScenePort["diffScene"]>;
    },
  };
}

export function createSceneArtifactSource(): SceneArtifactSource {
  return {
    async artifactsFor() {
      const svgBlob = await bridge.exportScene("svg");
      return {
        scene: bridge.readSceneDocument(),
        svg: await svgBlob.text(),
      };
    },
  };
}
