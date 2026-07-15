// golden-replay：注入介面的重放版實作。
// 引擎（packages/core/src/engine）不碰檔案系統與畫布，全走 EngineDeps 注入——
// 重放時 assets 與 stage-guides 讀 repo 真實資產（測的就是出貨資料），
// 場景與卷宗用記憶體假件（本卡驗的是感知品質，不是畫布與落盤）。

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import type {
  AssetsPort,
  DossierPort,
  DrawOutcome,
  EngineDossierPlan,
  GuidePort,
  Phase,
  SceneDigest,
  ScenePort,
  SessionState,
} from "../../packages/core/src/engine/types";

/** 從起點向上找 repo 根（以 assets/catalog.json 存在為判準）。 */
export function findRepoRoot(startDir: string): string {
  let dir = startDir;
  for (let i = 0; i < 10; i += 1) {
    if (existsSync(join(dir, "assets", "catalog.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`向上找不到 repo 根（assets/catalog.json）：起點 ${startDir}`);
}

export function makeAssetsPort(repoRoot: string): AssetsPort {
  const rules = JSON.parse(readFileSync(join(repoRoot, "assets", "router-rules.json"), "utf-8"));
  const catalog = JSON.parse(readFileSync(join(repoRoot, "assets", "catalog.json"), "utf-8"));
  return {
    rules,
    catalog,
    async diagramGuide(catalogId: string): Promise<string> {
      return readFileSync(join(repoRoot, "assets", "diagram-guides", `${catalogId}.md`), "utf-8");
    },
  };
}

/** stage-guides 佈局：assets/stage-guides/<half>/<stageId>/vN.json，取數字最大版。 */
export function makeGuidePort(repoRoot: string): GuidePort {
  const base = join(repoRoot, "assets", "stage-guides");
  const halves = readdirSync(base);
  return {
    async loadGuide(stageId: Phase) {
      for (const half of halves) {
        const dir = join(base, half, stageId);
        if (!existsSync(dir)) continue;
        const versions = readdirSync(dir)
          .map((f) => /^v(\d+)\.json$/.exec(f))
          .filter((m): m is RegExpExecArray => m !== null)
          .map((m) => Number(m[1]))
          .sort((a, b) => b - a);
        if (versions.length === 0) break;
        const raw = readFileSync(join(dir, `v${versions[0]}.json`), "utf-8");
        return JSON.parse(raw);
      }
      throw new Error(`stage-guide 不存在：${stageId}`);
    },
  };
}

const EMPTY_DIGEST: SceneDigest = {
  nodes: [],
  edges: [],
  groups: [],
  meta: { elementCount: 0, truncated: false },
};

export interface MemoryScene extends ScenePort {
  applied: Array<{ mode: string; count: number }>;
}

/** 記憶體場景：記錄套用過的骨架批次，digest 恆空（感知重放不依賴場景內容）。 */
export function makeScenePort(): MemoryScene {
  const applied: Array<{ mode: string; count: number }> = [];
  return {
    applied,
    async importMermaid(): Promise<readonly unknown[]> {
      return [];
    },
    // 上畫合約已改非同步（決策 2026-07-12 sceneport-async-batch-draw）：
    // 回 Promise<DrawOutcome>，重放假件一律當「整張畫完」。
    async applySkeleton(
      sk: readonly unknown[],
      mode: "draft" | "replace" | "update",
    ): Promise<DrawOutcome> {
      applied.push({ mode, count: sk.length });
      return { status: "completed" };
    },
    readScene(): SceneDigest {
      return structuredClone(EMPTY_DIGEST);
    },
    diffScene() {
      return { addedNodes: [], removedNodeIds: [], textChanges: [], addedEdges: [], removedEdges: [] };
    },
  };
}

export interface MemoryDossier extends DossierPort {
  plans: EngineDossierPlan[];
  sessions: Record<string, unknown>[];
  /** 最近一次 saveSession 的投影（重放主迴圈用它接續下一輪的 state）。 */
  lastProjection(): SessionState | null;
}

/** 記憶體卷宗：collectPlan 與 saveSession 都只收集，不碰檔案系統。 */
export function makeDossierPort(): MemoryDossier {
  const plans: EngineDossierPlan[] = [];
  const sessions: Record<string, unknown>[] = [];
  return {
    plans,
    sessions,
    async commitPlan(plan: EngineDossierPlan) {
      plans.push(plan);
      const written: string[] = [];
      for (const d of plan.diagrams ?? []) written.push(d.sceneFile);
      return { written };
    },
    async saveSession(schemaProjection: Record<string, unknown>) {
      sessions.push(schemaProjection);
      return { written: [".design/session.json"] };
    },
    lastProjection(): SessionState | null {
      if (sessions.length === 0) return null;
      return structuredClone(sessions[sessions.length - 1]) as unknown as SessionState;
    },
  };
}
