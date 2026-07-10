// StageGuide（階段引導）——移植自 src/jarvis/scripts/stage_guide.py（C-04 資料載入器）。
//
// 對照 docs/devplan-app-v1/03-interfaces.md §3.2：載入指定階段的最新版（或指定版）引導檔，
// 過 schema 驗證後把 goal、notGoals、hardRails、referenceQuestions 交給引擎組系統提示；
// StageGuide 本身不判斷現在是哪個階段（那是感知訊號加引擎門檻判斷的事），也不生成問句本身
// （02-components.md §3.3 的職責邊界）。
//
// IO 層與 T-13 的 validate.ts 同一先例：assets 路徑相對本檔編譯後位置固定
// （../../../assets/stage-guides），不像 Python 版用 find_assets_dir() 往上搜尋找兩種佈局——
// TS 只服務 monorepo 這一種佈局，未來打包時把 assets/ 複製到同一相對層數即可，不需要執行期
// 猜路徑。schema 驗證改呼叫共用的 validate(data, "stage-guide")（ajv 版，T-13 已落地）。

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validate } from "./validate";
import type { Phase } from "./router";

// goal 是這階段要釐清什麼；notGoals 是現在不要問不要做的事；referenceQuestions 是範例題庫
// （few-shot 啟發兼保底來源）；hardRails 是必守鐵律；fallback 是退路描述。
export interface StageGuideDoc {
  stageId: string;
  version?: string;
  goal: string;
  notGoals: string[];
  referenceQuestions: string[];
  hardRails: string[];
  fallback: string;
}

// stage 不存在，或指定版本不存在（fail-closed，不拿舊 guide 湊合）。
export class StageGuideNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StageGuideNotFoundError";
  }
}

// 檔案存在但不合 stage-guide schema（fail-closed）；類別定義住 validate.ts，本檔 re-export
// 維持既有 import 路徑一致，避免 packages/core/src/index.ts 的 `export *` barrel 檔對同名
// 類別撞名（與 router.ts 對 SchemaValidationError 的處理同一手法，見該檔案頭註解）。
export { SchemaValidationError } from "./validate";

const STAGE_GUIDES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../assets/stage-guides",
);

// 兩個 half，載入時都要掃（對照 Python 版 _HALVES）。
const HALVES = ["intent", "architecture"] as const;

interface CandidateFile {
  fullPath: string;
  filename: string;
}

// 從 'v3.json' 之類的檔名取出版號整數（3），解析失敗回傳 -1（對照 Python 版 _version_number）。
function versionNumber(filename: string): number {
  const match = /^v(\d+)\.json$/.exec(filename);
  return match ? Number(match[1]) : -1;
}

// 在 baseDir 底下兩個 half 蒐集所有符合 stageId 的版本檔案。
function listCandidateFiles(baseDir: string, stageId: string): CandidateFile[] {
  const candidates: CandidateFile[] = [];
  for (const half of HALVES) {
    const stageDir = path.join(baseDir, half, stageId);
    let entries: string[];
    try {
      entries = readdirSync(stageDir);
    } catch {
      continue; // 這個 half 底下沒有這個 stage 目錄，換下一個 half
    }
    for (const filename of entries) {
      const fullPath = path.join(stageDir, filename);
      if (versionNumber(filename) >= 0 && statSync(fullPath).isFile()) {
        candidates.push({ fullPath, filename });
      }
    }
  }
  return candidates;
}

// 從候選檔案中選出目標檔：指定 version 就精準比對檔名，否則取版號最大者；
// 找不到任何候選或指定版本不存在都丟 StageGuideNotFoundError（fail-closed）。
function selectVersionFile(
  candidates: readonly CandidateFile[],
  stageId: string,
  version: string | undefined,
): CandidateFile {
  if (candidates.length === 0) {
    throw new StageGuideNotFoundError(
      `查無 StageGuide：stageId=${JSON.stringify(stageId)}，在 intent/ 與 architecture/ 目錄下均未找到。`,
    );
  }

  if (version !== undefined) {
    const wantedName = `${version}.json`;
    const matched = candidates.find((c) => c.filename === wantedName);
    if (matched === undefined) {
      const available = candidates.map((c) => c.filename).sort();
      throw new StageGuideNotFoundError(
        `StageGuide ${JSON.stringify(stageId)} 不存在版本 ${JSON.stringify(version)}；可用版本：${JSON.stringify(available)}`,
      );
    }
    return matched;
  }

  return candidates.reduce((max, cur) =>
    versionNumber(cur.filename) > versionNumber(max.filename) ? cur : max,
  );
}

// 真正的載入邏輯：baseDir 可注入，供 loadGuide 指向真實的 assets/stage-guides/，
// 也供測試指向隔離的暫存目錄（不落在正式資產目錄，也不需要 mock 檔案系統）。
function loadGuideFromDir(baseDir: string, stageId: string, version?: string): StageGuideDoc {
  const candidates = listCandidateFiles(baseDir, stageId);
  const target = selectVersionFile(candidates, stageId, version);

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(target.fullPath, "utf-8"));
  } catch (err) {
    throw new StageGuideNotFoundError(`讀取 ${target.fullPath} 失敗：${(err as Error).message}`);
  }

  return validate<StageGuideDoc>(raw, "stage-guide");
}

/**
 * 載入指定階段的最新版（或指定版）StageGuide。
 *
 * 前置條件：assets/stage-guides/ 已打包進 app。
 * 後置條件：回傳的 guide 已通過 stage-guide schema 驗證。
 * 錯誤行為：stage 不存在或指定版本不存在 → StageGuideNotFoundError；
 * 檔案存在但不合 schema → SchemaValidationError——兩者都讓呼叫端（引擎）明確接住，
 * 不得拿舊 guide 湊合。
 */
export async function loadGuide(stageId: Phase, version?: string): Promise<StageGuideDoc> {
  return loadGuideFromDir(STAGE_GUIDES_DIR, stageId, version);
}

/**
 * 回傳 guide 的第一條 referenceQuestions，作為 FR-2 的 fail-closed 保底問句。
 * 純函式，不碰檔案系統，不判斷現在是哪個階段。
 */
export function fallbackQuestion(guide: StageGuideDoc): string {
  return guide.referenceQuestions[0]!;
}

// 供測試注入自訂 baseDir（見 test/stageGuide.test.ts 的版本選擇與 schema 失敗案例）；
// 不在 03-interfaces.md §3.2 的正式介面之列，是 loadGuide 的內部實作、對外仍以 loadGuide 為準。
export { loadGuideFromDir };
