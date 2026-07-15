// diagrams.json 的純函式層（T-26）：偵測 v1 條目、邊界輸入驗證解析、與 dossier-writer
// 落盤格式一致的序列化、以及路徑推導。皆為純函式，回傳新物件、不改輸入。
import { safeManifestKey, safeMmdFile } from "../lib/safeManifestKey";
import { MigrationError, type PersistedEntry, type PersistedManifest, type V1Entry } from "./types";

const MMD_SUFFIX = ".mmd";

/** .mmd → .scene.json（v2 編輯真相源路徑）。 */
export function sceneFileForMmd(mmdPath: string): string {
  return mmdPath.replace(/\.mmd$/, ".scene.json");
}

/** .mmd → .svg（重出的可讀物路徑）。 */
export function svgForMmd(mmdPath: string): string {
  return mmdPath.replace(/\.mmd$/, ".svg");
}

/** 一條值是否為合法的 PersistedEntry（catalogId／name 為字串，approxNote 為字串或 null）。 */
function isEntry(v: unknown): v is PersistedEntry {
  if (v === null || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  if (typeof e.catalogId !== "string" || typeof e.name !== "string") return false;
  return e.approxNote === null || e.approxNote === undefined || typeof e.approxNote === "string";
}

/**
 * 選填欄位 mermaidDraft 的防線（D6）：值必須是「卷宗內正典 .mmd 路徑」——與鍵同一道
 * safeMmdFile 正典化，擋 ../ 逃逸、絕對路徑、非 .mmd 型、以及誤把 Mermaid 原文當路徑。
 * 缺省合法（舊 manifest 向後相容）；有值但不合規 → 丟 MigrationError（fail-closed）。
 */
function checkMermaidDraft(key: string, value: unknown): void {
  if (value === undefined) return;
  if (typeof value !== "string" || safeMmdFile(value) === null) {
    throw new MigrationError(
      `diagrams.json 條目「${key}」的 mermaidDraft 不是卷宗內正典 .mmd 路徑` +
        `（可能夾帶 ../ 或不是路徑），遷移中止、原檔未動（fail-closed）。`,
    );
  }
}

/**
 * 解析 diagrams.json 字串為 PersistedManifest，fail-closed（不信任外部檔案內容）：
 *  1. 非 JSON、頂層非物件 → 丟 MigrationError。
 *  2. 任一鍵不是卷宗內正典路徑（C1：可能夾帶 ../ 逃逸）→ 丟 MigrationError、整批中止。
 *  3. 任一條目形狀不符 → 丟 MigrationError。
 * approxNote 缺省補 null。中止時原檔一律未動（尚未進入任何寫入）。
 */
export function parseManifest(raw: string): PersistedManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new MigrationError(`diagrams.json 不是合法 JSON，遷移中止（fail-closed）：${String(cause)}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MigrationError("diagrams.json 頂層必須是物件（一鍵一條），遷移中止（fail-closed）。");
  }
  const out: PersistedManifest = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    // C1 路徑逃逸防線：鍵先過共用正典化，不合正典（含 ../ 逃逸、多層、缺 diagrams/ 前綴）
    // 一律 fail-closed。安檢在任何檔案讀寫之前，原檔未動。
    if (safeManifestKey(key) === null) {
      throw new MigrationError(
        `diagrams.json 有可疑條目「${key}」（路徑不合卷宗內正典，可能夾帶 ../），遷移中止、原檔未動（fail-closed）。`,
      );
    }
    if (!isEntry(value)) {
      throw new MigrationError(`diagrams.json 條目「${key}」形狀不合（需含字串 catalogId 與 name），遷移中止。`);
    }
    // isEntry 沒驗 mermaidDraft 的型別（那是這道防線的職責），故以 unknown 取原始值檢查。
    checkMermaidDraft(key, (value as { mermaidDraft?: unknown }).mermaidDraft);
    out[key] = withOptionalDraft(
      { catalogId: value.catalogId, name: value.name, approxNote: value.approxNote ?? null },
      value.mermaidDraft,
    );
  }
  return out;
}

/** 有草稿路徑才附 mermaidDraft 鍵（缺省不強塞 null，讓舊形狀條目位元不變）。回新物件。 */
function withOptionalDraft(entry: PersistedEntry, mermaidDraft: string | undefined): PersistedEntry {
  return mermaidDraft === undefined ? entry : { ...entry, mermaidDraft };
}

/**
 * 序列化 PersistedManifest 為 diagrams.json 字串。格式刻意與 dossier-writer 的
 * buildManifestJson 一致（鍵字母序、值序 catalogId→name→approxNote、approxNote ?? null、
 * 兩空格縮排、結尾換行），讓遷移與後續卷宗落盤產出相容的 manifest（避免兩種形狀）。
 */
export function serializeManifest(manifest: PersistedManifest): string {
  const sorted: PersistedManifest = {};
  for (const key of Object.keys(manifest).sort()) {
    const e = manifest[key];
    sorted[key] = withOptionalDraft(
      { catalogId: e.catalogId, name: e.name, approxNote: e.approxNote ?? null },
      e.mermaidDraft,
    );
  }
  return JSON.stringify(sorted, null, 2) + "\n";
}

/** 只回傳尚未遷移的 v1 條目（鍵以 .mmd 結尾）；v2（.scene.json 鍵）不回。 */
export function detectV1Entries(manifest: PersistedManifest): V1Entry[] {
  return Object.entries(manifest)
    .filter(([key]) => key.endsWith(MMD_SUFFIX))
    .map(([key, e]) => ({ key, catalogId: e.catalogId, name: e.name, approxNote: e.approxNote }));
}

/**
 * 把一條 v1 條目升級為 v2：移除舊 .mmd 鍵、加入 sceneFile 鍵（承接 catalogId／name／
 * approxNote 出生紀錄），並把原 .mmd 鍵顯式記入 mermaidDraft（D6：草稿留檔不再只靠
 * 「同 basename 檔案在磁碟」的隱含慣例）。回傳新 manifest，不改輸入（不可變）。
 */
export function upgradeEntry(manifest: PersistedManifest, mmdKey: string, sceneFile: string): PersistedManifest {
  const { [mmdKey]: entry, ...rest } = manifest;
  if (entry === undefined) return manifest;
  return {
    ...rest,
    [sceneFile]: {
      catalogId: entry.catalogId,
      name: entry.name,
      approxNote: entry.approxNote,
      mermaidDraft: mmdKey,
    },
  };
}
