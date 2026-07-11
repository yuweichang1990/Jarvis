// golden-replay：主重放器（T-16）。
// 讀逐字稿逐輪餵引擎 runTurn，收集每輪 report_signals 的三軸分數與階段判定，
// 對 examples/expense-app 的基準比對，輸出 JSON＋markdown 報告。
//
// 用法（repo 根目錄）：
//   npm run golden:replay              離線（預錄假件，驗管線）
//   npm run golden:replay:live         真模型（需環境變數 ANTHROPIC_API_KEY）
//
// 狀態接續：runTurn 不回傳新 state；引擎第五步 saveSession 交出的 schema 投影
// 就是下一輪的 state（過了 session schema 驗證的合法形狀）。

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createEngine } from "../../packages/core/src/engine/index";
import { MATURITY_GATE } from "../../packages/core/src/engine/types";
import type { ApiPort, SessionState } from "../../packages/core/src/engine/types";
import { extractBaseline } from "./baseline";
import { summarize } from "./compare";
import { findRepoRoot, makeAssetsPort, makeDossierPort, makeGuidePort, makeScenePort } from "./ports";
import { renderMarkdown, type ReplayReport, type TurnRecord } from "./report";
import { makeScriptedApi, type Recordings } from "./scripted";
import { parseTranscript } from "./transcript";

const INITIAL_STATE: SessionState = {
  phase: "intent_open",
  intentCategory: "unclear",
  axisMaturity: { problemAndAudience: 0, userFlow: 0, businessValue: 0 },
};

export interface ReplayOptions {
  mode: "offline" | "live";
  dialoguePath?: string;
  api?: ApiPort;
}

export async function runReplay(opts: ReplayOptions): Promise<ReplayReport> {
  const repoRoot = findRepoRoot(process.cwd());
  const dialogue = (opts.dialoguePath ?? join("tests", "dialogues", "03-family-budget.md")).replace(/\\/g, "/");
  const turns = parseTranscript(join(repoRoot, dialogue));

  let api: ApiPort;
  if (opts.api !== undefined) {
    api = opts.api;
  } else if (opts.mode === "live") {
    const { makeLiveApi } = await import("./liveApi");
    api = makeLiveApi();
  } else {
    const recordings = JSON.parse(
      readFileSync(join(repoRoot, "tools", "golden-replay", "recordings.json"), "utf-8"),
    ) as Recordings;
    api = makeScriptedApi(recordings);
  }

  const dossier = makeDossierPort();
  const engine = createEngine({
    api,
    scene: makeScenePort(),
    dossier,
    assets: makeAssetsPort(repoRoot),
    guides: makeGuidePort(repoRoot),
  });

  const records: TurnRecord[] = [];
  let state: SessionState = structuredClone(INITIAL_STATE);
  for (const t of turns) {
    const diagramsBefore = new Set((state.diagrams ?? []).map((d) => d.catalogId));
    const result = await engine.runTurn(state, { userText: t.userText });
    const next = dossier.lastProjection();
    if (next !== null) state = next;
    const diagramsDrawn = (state.diagrams ?? [])
      .map((d) => d.catalogId)
      .filter((id) => !diagramsBefore.has(id));
    records.push({
      turn: t.turn,
      userText: t.userText,
      phase: result.signal.phase,
      intentCategory: result.signal.intentCategory,
      axisMaturity: { ...result.signal.axisMaturity },
      diagramsDrawn,
      warnings: result.warnings ?? [],
    });
  }

  const baseline = extractBaseline(repoRoot);
  const comparison = summarize(records.map((r) => r.axisMaturity), baseline, MATURITY_GATE);
  const usage = api.getSessionUsage();
  return {
    mode: opts.mode,
    dialogue,
    tolerancePerAxis: 0.1,
    turns: records,
    baseline,
    comparison,
    generatedNote:
      opts.mode === "live"
        ? `真模型重放；本次用量 ${usage.totalTokens} tokens、約 ${usage.estimatedUSD.toFixed(4)} USD`
        : "離線重放（預錄假件）：驗證的是重放管線本身，分數不代表模型真實感知",
  };
}

export async function main(argv: string[]): Promise<number> {
  const mode = argv.includes("--live") ? "live" : "offline";
  const report = await runReplay({ mode });
  const repoRoot = findRepoRoot(process.cwd());
  const outDir = join(repoRoot, "tools", "golden-replay", "out");
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, `report-${mode}.json`);
  const mdPath = join(outDir, `report-${mode}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf-8");
  writeFileSync(mdPath, renderMarkdown(report), "utf-8");
  console.log(`重放完成（${mode}）：${report.turns.length} 輪`);
  for (const row of report.comparison.axisRows) {
    console.log(
      `  ${row.axis}: 重放 ${row.replay} / 基準 ${row.baseline} / 差 ${row.delta.toFixed(3)} ${row.withinTolerance ? "" : "⚠ 超容差"}`,
    );
  }
  console.log(`  判定：${report.comparison.verdict}`);
  console.log(`  報告：${jsonPath}`);
  console.log(`        ${mdPath}`);
  return report.comparison.verdict === "fail" ? 1 : 0;
}

// esbuild bundle 直接執行時的入口（vitest import 本檔時不觸發）。
if (process.argv[1] !== undefined && process.argv[1].endsWith("replay.mjs")) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(String(err instanceof Error ? err.message : err));
      process.exit(2);
    },
  );
}
