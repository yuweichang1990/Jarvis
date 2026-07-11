// .mmd 舊卷宗單向遷移的入口（T-26）。決定性、不呼叫 AI、可離線：把 v1 卷宗第一次在
// app 打開時的 .mmd 圖轉成 v2 場景 JSON。五種原生圖型（flowchart／sequence／class／
// state／ER，用 catalog 的 mermaidType 對照）經注入的 convert 轉入場景檔並重出 SVG；
// 非原生者原地不動、列「待對談中重畫」。可重入、原檔（.mmd／.png）位元不變。
//
// UI 接線留組裝層：首開偵測與徵求同意屬 UI——先 detectV1Entries(manifest) 判斷有沒有
// v1 條目要轉（有才提示「原始檔會原樣保留」，點頭才呼叫本入口）。本模組只做轉檔本身。
//
// 錯誤契約（審查 H1）：所有失敗（讀檔、轉換、路徑不合正典、catalog 損毀、非預期 I/O）
// 一律 fail-closed 收斂成 MigrationError，訊息白話說明「遷移中止、原檔未受影響」；卷宗停在
// 合法混合狀態（部分已遷移、其餘仍 v1），重跑從斷點接續。
import { JARVIS_DIRECTORY_DOCUMENTS, JARVIS_ENCODING_UTF8 } from "../platform/types";
import { canonicalizeScene } from "jarvis-core/src/dossier";
import { safeSceneFile } from "../lib/safeManifestKey";
import { detectV1Entries, parseManifest, sceneFileForMmd, serializeManifest, svgForMmd, upgradeEntry } from "./manifest";
import { writeAtomic } from "./atomicWrite";
import {
  MigrationError,
  type DeferredEntry,
  type MigrationDeps,
  type MigrationResult,
  type PersistedManifest,
} from "./types";

const MANIFEST_REL = ".design/diagrams.json";

// mermaid-to-excalidraw 原生可轉的五種圖型（04-data §6.2）；其餘走保底鏈、不自動轉。
const NATIVE_MERMAID_TYPES = new Set(["flowchart", "sequenceDiagram", "classDiagram", "stateDiagram-v2", "erDiagram"]);

/**
 * 查 catalog 的 mermaidType。catalogId 在圖目錄查無此 id → manifest 可能損毀，fail-closed
 * 丟 MigrationError（審查 L：不靜默當非原生 deferred）；查得但無 mermaidType → 回 null。
 */
function mermaidTypeOf(catalog: MigrationDeps["catalog"], catalogId: string): string | null {
  const entry = catalog.find((c) => c.id === catalogId);
  if (entry === undefined) {
    throw new MigrationError(`manifest 的 catalogId「${catalogId}」在圖目錄查無此 id（manifest 可能損毀），遷移中止。`);
  }
  const t = entry.mermaidType;
  return typeof t === "string" ? t : null;
}

/** 錯誤訊息看起來是不是「檔案不存在」（跨平台無統一 code，只能比對訊息特徵）。 */
function isNotFoundError(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message ?? err).toLowerCase();
  return (
    msg.includes("enoent") ||
    msg.includes("does not exist") ||
    msg.includes("not exist") ||
    msg.includes("no such file") ||
    msg.includes("not found")
  );
}

/** 讀 UTF-8 文字檔；讀取失敗（缺檔或 I/O）統一收斂成 MigrationError（審查 H1）。 */
async function readTextFile(deps: MigrationDeps, rel: string): Promise<string> {
  const directory = deps.directory ?? JARVIS_DIRECTORY_DOCUMENTS;
  try {
    const res = await deps.fs.readFile({ path: `${deps.root}/${rel}`, directory, encoding: JARVIS_ENCODING_UTF8 });
    return typeof res.data === "string" ? res.data : await res.data.text();
  } catch (err) {
    if (err instanceof MigrationError) throw err;
    throw new MigrationError(`原始檔案讀取失敗，遷移中止（原檔未受影響）：${rel}（${String(err)}）`);
  }
}

/** convert 失敗統一收斂成 MigrationError（審查 H1）。 */
async function convertSafely(
  deps: MigrationDeps,
  input: { mmd: string; catalogId: string },
): Promise<{ scene: unknown; svg: string }> {
  try {
    return await deps.convert(input);
  } catch (err) {
    if (err instanceof MigrationError) throw err;
    throw new MigrationError(`圖形轉換失敗，遷移中止：${input.catalogId}（${String(err)}）`);
  }
}

/**
 * 查某檔是否存在。「找不到」回 false；非「找不到」的 I/O 錯（權限、裝置）不當成不存在
 * 靜默略過，往上收斂成 MigrationError（審查 L）。
 */
async function fileExists(deps: MigrationDeps, rel: string): Promise<boolean> {
  const directory = deps.directory ?? JARVIS_DIRECTORY_DOCUMENTS;
  try {
    await deps.fs.stat({ path: `${deps.root}/${rel}`, directory });
    return true;
  } catch (err) {
    if (isNotFoundError(err)) return false;
    throw new MigrationError(`檢查檔案是否存在時發生非預期的檔案系統錯誤，遷移中止：${rel}（${String(err)}）`);
  }
}

/**
 * 遷移一份卷宗。讀 .design/diagrams.json，逐條分流：
 *  - 已是 v2（鍵為 .scene.json）→ 跳過（可重入，manifest 為真相）。
 *  - v1 .mmd 且原生 → 場景檔與 SVG 都在則只補升 manifest（可重入：已成檔案不重做）；只有
 *    場景檔在但 SVG 缺（審查 M1）則重轉、場景檔＋SVG 一起重出；否則 convert 轉入、
 *    canonicalizeScene 規範化、原子寫 [場景檔, SVG, 升級後的 diagrams.json]。
 *  - v1 .mmd 且非原生 → 原地不動，列 deferred。
 * 任一步失敗即 fail-closed 中止（該張已回滾），卷宗停在合法混合狀態，重跑從斷點接續。
 */
export async function migrateDossier(deps: MigrationDeps): Promise<MigrationResult> {
  const original = parseManifest(await readTextFile(deps, MANIFEST_REL));
  // v1 條目集合（供分類）；current 是隨每張成功遷移而累積升級的工作副本（不可變更新）。
  const v1Keys = new Set(detectV1Entries(original).map((e) => e.key));
  let current: PersistedManifest = original;

  const migrated: string[] = [];
  const skipped: string[] = [];
  const deferred: DeferredEntry[] = [];

  for (const key of Object.keys(original).sort()) {
    if (!v1Keys.has(key)) {
      skipped.push(key); // 已是 v2（.scene.json 鍵）→ 已遷移，跳過
      continue;
    }
    const entry = original[key];
    const mermaidType = mermaidTypeOf(deps.catalog, entry.catalogId);
    if (mermaidType === null || !NATIVE_MERMAID_TYPES.has(mermaidType)) {
      deferred.push({
        key,
        catalogId: entry.catalogId,
        mermaidType,
        reason: `非原生圖型（${mermaidType ?? "查無"}），待對談中重畫`,
      });
      continue;
    }

    const sceneFile = sceneFileForMmd(key);
    // 防禦縱深（審查 C1）：推導出的場景檔路徑再過一次正典化。key 已於 parseManifest 正典化，
    // 理論上必過；不過則 fail-closed，絕不把可疑路徑交給檔案系統。
    if (safeSceneFile(sceneFile) === null) {
      throw new MigrationError(`推導的場景檔路徑不合正典：${sceneFile}，遷移中止。`);
    }
    const svgFile = svgForMmd(key);

    // 可重入（審查 M1）：場景檔與 SVG 都在 → 前次已完整產出，不重轉、只補升 manifest。
    if ((await fileExists(deps, sceneFile)) && (await fileExists(deps, svgFile))) {
      current = upgradeEntry(current, key, sceneFile);
      await writeAtomic(deps, [{ rel: MANIFEST_REL, data: serializeManifest(current) }]);
      skipped.push(sceneFile);
      continue;
    }

    // 否則（含「場景檔在但 SVG 缺」）走完整轉換，場景檔＋SVG 一起重出。
    const mmd = await readTextFile(deps, key);
    const { scene, svg } = await convertSafely(deps, { mmd, catalogId: entry.catalogId });
    current = upgradeEntry(current, key, sceneFile);
    await writeAtomic(deps, [
      { rel: sceneFile, data: canonicalizeScene(scene) },
      { rel: svgFile, data: svg },
      { rel: MANIFEST_REL, data: serializeManifest(current) },
    ]);
    migrated.push(sceneFile);
  }

  return {
    migrated: migrated.sort((a, b) => a.localeCompare(b)),
    skipped: skipped.sort((a, b) => a.localeCompare(b)),
    deferred: deferred.sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export { MigrationError };
