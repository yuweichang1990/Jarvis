// 組裝層（T-25）：把 scene-bridge facade 接成引擎的 ScenePort 與
// DossierWriter 的 SceneArtifactSource。引擎與寫入器都不 import Excalidraw——
// 一切經 scene-bridge（架構圈禁規則 b 的收口不變）。
//
// 分批上畫（docs/decisions/2026-07-12-sceneport-async-batch-draw.md）：applySkeleton
// 是可等待的——批次計畫交給注入的呈現者（AppShell 接 CanvasHost 節奏器）演出，
// 畫完或被人中斷才 resolve，引擎等落定後才寫卷宗；沒有呈現者（或只有一批）就
// 一次到位、立即回 completed。
import type { DrawOutcome, EngineDeps } from "jarvis-core/src/engine";
import * as bridge from "../scene-bridge";
import type { SceneArtifactSource } from "../dossier-writer";
import type { DrawingJob } from "../ui";

type ScenePort = EngineDeps["scene"];

/** 呈現者：AppShell 注入——把 DrawingJob 交給 CanvasHost 節奏器演出並回報結果。 */
export type PresentDrawing = (job: DrawingJob) => Promise<DrawOutcome>;

/** 每批間隔毫秒（05-flows §3.b 的 150–250ms 帶中值；節奏器仍會夾範圍）。 */
const BATCH_INTERVAL_MS = 200;

export function createScenePort(present?: PresentDrawing): ScenePort {
  // scene-bridge 的 ApplyOutcome 與引擎的 DrawOutcome 結構相同（bridge 不 import
  // 引擎型別，靠結構相容對接），這裡只補上節奏參數再轉交。
  const presenter: bridge.ApplyPresenter | undefined =
    present === undefined
      ? undefined
      : async (job) =>
          present({
            batches: [...job.batches],
            paintBatch: job.paintBatch,
            intervalMs: BATCH_INTERVAL_MS,
          });

  return {
    async importMermaid(source, catalogId) {
      // catalogId 一路傳進補鍵層當 frameTag：不同張圖各歸各的 frame，
      // replace 軌才不會互相清掉對方的元素（決策第 4 條修掉的舊缺陷）。
      return bridge.importMermaid(source, { catalogId });
    },
    async applySkeleton(sk, mode) {
      return bridge.applySkeleton(sk as bridge.ApplyBatchSource, mode, presenter);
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
