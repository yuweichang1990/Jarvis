// 檔案櫃的決定性純函式（T-23）。同輸入永遠同輸出，可單元測試——把「檔案系統列出來的東西」
// 整理成畫面要的卷宗檢視，判斷孤兒圖，結構驗證場景檔，解析 markdown 安全子集。碰 IO 與 React
// 的部分不在這裡（在 FileCabinetStore.ts 與 FileCabinet.tsx）。
import { safeMmdFile, safeSceneFile } from "../lib/safeManifestKey";
import { CABINET_COPY } from "./FileCabinetTypes";

// safeSceneFile 已抽成 packages/app/src/lib/safeManifestKey.ts 與 T-26 遷移共用（行為不變）；
// 這裡 re-export 維持既有對外介面與測試的 import 路徑。
export { safeSceneFile };

// ─── 卷宗檔案清單 ───────────────────────────────────────────────

export type MarkdownKind = "intent" | "architecture" | "glossary" | "readme";

export interface MarkdownItem {
  kind: MarkdownKind;
  path: string; // 相對卷宗根，例：intent.md
  label: string; // 顯示名，例：意圖 intent
}

export type OrphanKind = "missing-file" | "unlisted" | "invalid";

export interface DiagramItem {
  sceneFile: string; // 相對卷宗根，例：diagrams/00-bridge.scene.json
  name: string; // 顯示名（頂欄圖名用）
  catalogId?: string;
  approxNote: string | null;
  svgPath: string | null; // 匯出 SVG 的相對路徑（存在才有）
  mermaidDraftPath: string | null; // AI 草稿留檔（.mmd）的相對路徑（存在才有，D6）
  orphan: OrphanKind | null;
}

export interface DossierView {
  name: string; // 卷宗資料夾名（同時當顯示名）
  markdownFiles: MarkdownItem[];
  diagrams: DiagramItem[];
}

/** diagrams.json 的一條紀錄（buildManifestJson 寫出的形狀：鍵為 sceneFile）。 */
export interface ManifestEntry {
  catalogId?: string;
  name?: string;
  approxNote?: string | null;
  mermaidDraft?: string | null; // 選填（D6）：AI 草稿留檔的正典相對路徑；舊 manifest 沒有
}
export type Manifest = Record<string, ManifestEntry>;

const MARKDOWN_ORDER: ReadonlyArray<{ file: string; kind: MarkdownKind; label: string }> = [
  { file: "intent.md", kind: "intent", label: "意圖 intent" },
  { file: "architecture.md", kind: "architecture", label: "架構 architecture" },
  { file: "glossary.md", kind: "glossary", label: "詞彙 glossary" },
  { file: "README.md", kind: "readme", label: "索引 README" },
];

const SCENE_SUFFIX = ".scene.json";
const DIAGRAMS_PREFIX = "diagrams/";

/** 安全解析 diagrams.json（壞檔不炸，fail-closed 回空 manifest，讓場景檔全數落為孤兒）。 */
export function parseManifest(raw: string): Manifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  return parsed as Manifest;
}

/** 場景檔基名（diagrams/00-bridge.scene.json → 00-bridge）；非場景檔回 null。 */
function sceneBase(fileName: string): string | null {
  return fileName.endsWith(SCENE_SUFFIX) ? fileName.slice(0, -SCENE_SUFFIX.length) : null;
}

/**
 * 把「卷宗根的檔名」「diagrams/ 的檔名」「manifest」整理成畫面要的卷宗檢視。
 * 純函式、決定性（清單一律排序）。孤兒判定：manifest 登記了卻沒場景檔 → missing-file；
 * 場景檔在卻沒登記 → unlisted（e2e 第 27 條）。
 */
export function buildDossierView(input: {
  name: string;
  rootFiles: readonly string[];
  diagramFiles: readonly string[];
  manifest: Manifest;
}): DossierView {
  const rootSet = new Set(input.rootFiles);
  const markdownFiles = MARKDOWN_ORDER.filter((m) => rootSet.has(m.file)).map((m) => ({
    kind: m.kind,
    path: m.file,
    label: m.label,
  }));

  const svgPresent = new Set(input.diagramFiles.filter((f) => f.endsWith(".svg")));
  const scenesPresent = new Set(
    input.diagramFiles.map(sceneBase).filter((b): b is string => b !== null),
  );
  const mmdPresent = new Set(
    input.diagramFiles.filter((f) => f.endsWith(".mmd")).map((f) => `${DIAGRAMS_PREFIX}${f}`),
  );
  const svgFor = (base: string): string | null =>
    svgPresent.has(`${base}.svg`) ? `${DIAGRAMS_PREFIX}${base}.svg` : null;
  // D6：草稿路徑——manifest 顯式欄位優先（值先過 safeMmdFile 正典化，壞值 fail-closed
  // 回 null、不回退，原始值絕不進任何路徑欄位）；無欄位時回退舊慣例（同 basename 的
  // .mmd 檔在磁碟才有）。兩條路都要求檔案實際存在，不憑空造路徑。
  const draftFor = (entry: ManifestEntry | undefined, base: string): string | null => {
    if (typeof entry?.mermaidDraft === "string") {
      const canonical = safeMmdFile(entry.mermaidDraft);
      return canonical !== null && mmdPresent.has(canonical) ? canonical : null;
    }
    const conventional = `${DIAGRAMS_PREFIX}${base}.mmd`;
    return mmdPresent.has(conventional) ? conventional : null;
  };

  const byScene = new Map<string, DiagramItem>();
  const invalid: DiagramItem[] = [];
  // 先放 manifest 登記的（含找不到場景檔的孤兒）。鍵是不可信外部內容，先過 safeSceneFile。
  for (const [key, entry] of Object.entries(input.manifest)) {
    const canonical = safeSceneFile(key);
    if (canonical === null) {
      // H1 fail-closed：不合正典的鍵標為 invalid，且中性化——sceneFile 設空字串（絕不放原始鍵，
      // 後續不對它做任何 I/O）、不採信 entry.name（避免用友善名冒充正常圖），原始鍵僅當顯示文字。
      invalid.push({ sceneFile: "", name: key, approxNote: null, svgPath: null, mermaidDraftPath: null, orphan: "invalid" });
      continue;
    }
    const base = canonical.slice(DIAGRAMS_PREFIX.length, -SCENE_SUFFIX.length);
    const present = scenesPresent.has(base);
    byScene.set(canonical, {
      sceneFile: canonical,
      name: entry.name ?? base,
      catalogId: entry.catalogId,
      approxNote: entry.approxNote ?? null,
      svgPath: svgFor(base),
      mermaidDraftPath: draftFor(entry, base),
      orphan: present ? null : "missing-file",
    });
  }
  // 再補「場景檔在但 manifest 沒登記」的孤兒。
  for (const base of scenesPresent) {
    const sceneFile = `${DIAGRAMS_PREFIX}${base}${SCENE_SUFFIX}`;
    if (byScene.has(sceneFile)) continue;
    byScene.set(sceneFile, {
      sceneFile,
      name: base,
      approxNote: null,
      svgPath: svgFor(base),
      mermaidDraftPath: draftFor(undefined, base),
      orphan: "unlisted",
    });
  }

  const diagrams = [...byScene.values()].sort((a, b) => a.sceneFile.localeCompare(b.sceneFile));
  const invalidSorted = invalid.sort((a, b) => a.name.localeCompare(b.name));
  return { name: input.name, markdownFiles, diagrams: [...diagrams, ...invalidSorted] };
}

// ─── 場景檔結構驗證（e2e 第 25 條、FR-26）─────────────────────────

export type SceneValidation =
  | { ok: true; scene: { elements: unknown[]; [key: string]: unknown } }
  | { ok: false; reason: string };

/**
 * 結構驗證一份場景檔的原始字串：必須是能解析的 JSON、頂層是物件、帶 elements 陣列。
 * 六份 schema 沒有「完整 Excalidraw 場景」這一份，故這裡做的是載入前的邊界結構檢查——
 * 驗不過一律 fail-closed（回 ok:false 附白話原因），呼叫端據此留舊景、不呼叫載回。
 */
export function validateSceneRaw(raw: string): SceneValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "不是有效的 JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: "場景檔頂層不是物件" };
  }
  const elements = (parsed as Record<string, unknown>).elements;
  if (!Array.isArray(elements)) {
    return { ok: false, reason: "場景檔缺少 elements 陣列" };
  }
  // M1：每個元素必須是非 null 的物件（擋 [null]、[42] 這類壞資料，避免載入後炸畫布）。
  for (const el of elements) {
    if (typeof el !== "object" || el === null || Array.isArray(el)) {
      return { ok: false, reason: "elements 內含非物件項目" };
    }
  }
  return { ok: true, scene: parsed as { elements: unknown[]; [key: string]: unknown } };
}

// ─── markdown 安全子集解析 ───────────────────────────────────────

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "list"; items: string[] }
  | { type: "paragraph"; text: string };

/**
 * 把 markdown 解析成安全的區塊序列——只認標題（# ## ###）與清單（- 或 *），其餘一律當段落。
 * 不解析行內強調、連結、圖片、HTML；文字原樣帶出（呈現層一律當純文字渲染，天然防 XSS）。
 */
export function parseMarkdownBlocks(md: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ type: "paragraph", text: paragraph.join("\n") });
      paragraph = [];
    }
  };
  const flushList = (): void => {
    if (list.length > 0) {
      blocks.push({ type: "list", items: list });
      list = [];
    }
  };

  for (const rawLine of md.split("\n")) {
    const line = rawLine.replace(/\s+$/, "");
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const listItem = /^\s*[-*]\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, text: heading[2] });
    } else if (listItem) {
      flushParagraph();
      list.push(listItem[1]);
    } else if (line.trim() === "") {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}

/** 近似圖顯示名加「(近似)」小標；一般圖原樣。 */
export function displayDiagramName(item: DiagramItem): string {
  return item.approxNote ? `${item.name}（${CABINET_COPY.approxTag}）` : item.name;
}
