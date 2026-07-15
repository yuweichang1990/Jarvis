// DossierWriter 落盤轉接層（T-18，app 半）。createDossierWriter 回傳實作引擎 DossierPort
// 的 { commitPlan, saveSession }：commitPlan 落盤文件與圖（intent.md、architecture.md、
// glossary.md、README.md、diagrams/*.scene.json、*.svg、.design/diagrams.json）；
// saveSession 落盤 .design/session.json。兩者都走兩階段 fail-closed——先寫暫存、全部成功
// 才改名就位，任何一步失敗刪暫存、不留半成品（O-1：只寫 deps.root 之下）。
//
// 驗證與渲染全走 core 純函式（jarvis-core/src/dossier）；匯出圖向注入的 SceneBridge 要，
// 本層不 import scene-bridge 實作（core 亦不 import app，架構測試會擋）。
//
// 與引擎的分工：commitPlan 只驗它實際會寫的東西（文件與圖），不含 session——session.json
// 由 saveSession 寫、且它收到的是引擎已投影過的 schema-valid 狀態；避免 commitPlan 誤把
// 帶 lastSceneDigest（schema 尚無此欄）的暫態 session 判為不合法。
import { JARVIS_DIRECTORY_DOCUMENTS, JARVIS_ENCODING_UTF8, type Directory } from "../platform/types";
import { safeMmdFile } from "../lib/safeManifestKey";
import { SchemaValidationError, validate } from "jarvis-core/src/validate";
import {
  canonicalizeScene,
  renderArchitectureMd,
  renderGlossaryMd,
  renderIntentMd,
  renderReadme,
  validatePlan,
  willWriteArchitecture,
  willWriteIntent,
} from "jarvis-core/src/dossier";
import type { DiagramEntry, DossierWritePlan } from "jarvis-core/src/dossier";
import {
  DossierWriteError,
  type CommitInput,
  type DossierWriterDeps,
  type FilesystemLike,
  type SceneArtifactSource,
} from "./types";

const TMP_SUFFIX = ".jarvis-tmp";

/** 一個待落盤檔案：rel 是相對卷宗根的路徑；binary=true 時 data 是 base64。 */
interface FileEntry {
  rel: string;
  data: string;
  binary?: boolean;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// 文件類（markdown 與 diagrams.json）；README 一律重生。「會不會寫 intent.md／
// architecture.md」用 core 的共享判準（willWriteIntent／willWriteArchitecture），與
// renderReadme 的存在狀態同一份，杜絕 README 說「尚未建立」但檔案剛寫下去的矛盾（審查 M1）。
function buildDocFiles(plan: CommitInput, lastUpdated: string): FileEntry[] {
  const normalized: DossierWritePlan = { ...plan, dossierRoot: "" };
  const files: FileEntry[] = [];
  if (willWriteIntent(normalized)) {
    files.push({ rel: "intent.md", data: renderIntentMd(normalized) });
  }
  if (willWriteArchitecture(normalized)) {
    files.push({ rel: "architecture.md", data: renderArchitectureMd(normalized) });
  }
  const glossary = renderGlossaryMd(normalized);
  if (glossary !== null) {
    files.push({ rel: "glossary.md", data: glossary });
  }
  if (plan.diagrams !== undefined) {
    files.push({ rel: ".design/diagrams.json", data: buildManifestJson(plan.diagrams) });
  }
  files.push({ rel: "README.md", data: renderReadme({ ...normalized, lastUpdated }) });
  return files;
}

// diagrams.json：鍵為 sceneFile、值為 {catalogId, name, approxNote[, mermaidDraft]}，
// 鍵排序（決定性）。mermaidDraft（D6）：manifest 層的 mermaidDraft 是「卷宗內正典 .mmd
// 路徑」（遷移產物的草稿留檔）；引擎 session 層的同名欄位目前裝的是 Mermaid 原文
// （engine 的 buildDiagramEntry 放 draft.source，僅供 session 追溯），不是路徑——所以
// 這裡過 safeMmdFile 正典化：是正典路徑才落欄位，原文或其他非路徑值一律不寫進 manifest
// （../ 逃逸與絕對路徑更早已被 validatePlan 整批拒寫）。兩層語意的收斂另列已知債。
function buildManifestJson(diagrams: DiagramEntry[]): string {
  const manifest: Record<string, unknown> = {};
  for (const d of [...diagrams].sort((a, b) => a.sceneFile.localeCompare(b.sceneFile))) {
    const draftPath = d.mermaidDraft === undefined ? null : safeMmdFile(d.mermaidDraft);
    manifest[d.sceneFile] = {
      catalogId: d.catalogId,
      name: d.name,
      approxNote: d.approxNote ?? null,
      ...(draftPath === null ? {} : { mermaidDraft: draftPath }),
    };
  }
  return JSON.stringify(manifest, null, 2) + "\n";
}

// 圖檔：每張圖的規範化場景 JSON 與 SVG（＋選配 PNG），向 SceneBridge 要匯出物。
async function gatherDiagramFiles(plan: CommitInput, sceneSource: SceneArtifactSource): Promise<FileEntry[]> {
  const files: FileEntry[] = [];
  for (const entry of plan.diagrams ?? []) {
    const artifacts = await sceneSource.artifactsFor(entry);
    files.push({ rel: entry.sceneFile, data: canonicalizeScene(artifacts.scene) });
    files.push({ rel: entry.exports.svg, data: artifacts.svg });
    if (entry.exports.png && artifacts.png !== undefined) {
      files.push({ rel: entry.exports.png, data: artifacts.png, binary: true });
    }
  }
  return files;
}

// 「檔案不存在」的錯誤形狀判斷（與 FileCabinet 的 NotFoundClassifier 同一約定，
// 另加訊息啟發式涵蓋真 Capacitor 外掛的措辭）。只用於 deleteIfExists 的忽略分支。
function isNotFoundErr(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  if (e.name === "NotFoundError" || e.code === "NOT_FOUND") return true;
  return typeof e.message === "string" && /not.*(exist|found)|no such file/i.test(e.message);
}

// 先刪目的地（不存在忽略、其他錯如實丟）——rename 覆蓋語意防禦的共用小工具。
async function deleteIfExists(
  fs: DossierWriterDeps["fs"],
  path: string,
  directory: Directory,
): Promise<void> {
  try {
    await fs.deleteFile({ path, directory });
  } catch (err) {
    if (!isNotFoundErr(err)) throw err;
  }
}

/**
 * 兩階段 fail-closed 落盤：先把每個檔案寫到 <path>.jarvis-tmp（recursive 建目錄），
 * 全部成功才逐一改名就位。任一步失敗一律「歸零」（審查 CRITICAL）——把尚未改名的
 * 暫存檔與「這次已經改名就位的最終檔」全部刪掉，讓整個操作真正回到未動過的狀態，
 * 再拋 DossierWriteError。v1 卷宗檔為整檔重寫，刪除歸零最簡單也最誠實（重跑即重生）。
 * 回傳實際寫入的相對路徑清單（排序後，決定性）。
 */
async function writeAtomic(deps: DossierWriterDeps, files: FileEntry[]): Promise<string[]> {
  const directory = deps.directory ?? JARVIS_DIRECTORY_DOCUMENTS;
  const full = (rel: string) => `${deps.root}/${rel}`;
  const stagedTmp: string[] = [];
  const renamedFinal: string[] = [];
  try {
    for (const f of files) {
      const tmp = full(f.rel) + TMP_SUFFIX;
      await deps.fs.writeFile({
        path: tmp,
        data: f.data,
        directory,
        recursive: true,
        ...(f.binary ? {} : { encoding: JARVIS_ENCODING_UTF8 }),
      });
      stagedTmp.push(tmp);
    }
    for (const f of files) {
      // rename 覆蓋語意防禦（T-25 審查 H）：部分平台的原生 rename 對「目的地已存在」
      // 丟錯而非覆蓋（POSIX 會覆蓋、iOS 不保證）。先刪目的地——不存在忽略、其他錯
      // 如實丟；會覆蓋的平台零副作用，不覆蓋的平台由此補洞。
      await deleteIfExists(deps.fs, full(f.rel), directory);
      await deps.fs.rename({ from: full(f.rel) + TMP_SUFFIX, to: full(f.rel), directory, toDirectory: directory });
      renamedFinal.push(full(f.rel));
    }
  } catch (err) {
    // 歸零：刪剩餘暫存檔（已被 rename 消費者刪除會失敗、無害）與已就位的最終檔。
    for (const path of [...stagedTmp, ...renamedFinal]) {
      try {
        await deps.fs.deleteFile({ path, directory });
      } catch {
        /* 清理失敗不覆蓋原始錯誤（暫存檔帶 .jarvis-tmp 後綴，不污染卷宗可見檔案） */
      }
    }
    throw new DossierWriteError(`落盤失敗，已回滾（未留半成品）：${String((err as Error).message ?? err)}`);
  }
  return files.map((f) => f.rel).sort((a, b) => a.localeCompare(b));
}

export interface DossierWriter {
  commitPlan(plan: CommitInput): Promise<{ written: string[] }>;
  saveSession(
    schemaProjection: Record<string, unknown>,
    sceneDigestSnapshot?: unknown,
  ): Promise<{ written: string[] }>;
}

export function createDossierWriter(deps: DossierWriterDeps): DossierWriter {
  const now = deps.now ?? todayIso;

  async function commitPlan(plan: CommitInput): Promise<{ written: string[] }> {
    // 第一階段：全部驗證（不含 session——見檔頭分工說明）。非空錯誤清單 → 整批不寫。
    const errors = validatePlan({ ...plan, dossierRoot: deps.root, session: undefined }, deps.catalog);
    if (errors.length > 0) {
      throw new DossierWriteError(`卷宗驗證未過，未落盤任何檔案（fail-closed）：\n- ${errors.join("\n- ")}`);
    }
    const docFiles = buildDocFiles(plan, plan.lastUpdated ?? now());
    const diagramFiles = await gatherDiagramFiles(plan, deps.sceneSource);
    const written = await writeAtomic(deps, [...docFiles, ...diagramFiles]);
    return { written };
  }

  async function saveSession(
    schemaProjection: Record<string, unknown>,
    sceneDigestSnapshot?: unknown,
  ): Promise<{ written: string[] }> {
    // fail-closed 到位（審查 M2）：落盤前先驗投影過 session schema，驗不過整筆不寫。
    // 在併入 lastSceneDigest 之前驗——session.schema 尚無該欄，投影才是 schema 的驗證對象。
    try {
      validate(schemaProjection, "session");
    } catch (err) {
      if (err instanceof SchemaValidationError) {
        throw new DossierWriteError(`session 投影未過 schema，未寫 session.json（fail-closed）：${err.message}`);
      }
      throw err;
    }
    const sessionData =
      sceneDigestSnapshot !== undefined
        ? { ...schemaProjection, lastSceneDigest: sceneDigestSnapshot }
        : schemaProjection;
    const written = await writeAtomic(deps, [
      { rel: ".design/session.json", data: JSON.stringify(sessionData, null, 2) + "\n" },
    ]);
    return { written };
  }

  return { commitPlan, saveSession };
}
