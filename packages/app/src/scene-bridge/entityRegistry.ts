// 元件戶口名簿的檔案層（F4）：把一筆筆跨圖身分名冊（RegistryEntry）建構、序列化、
// 讀回。名簿住卷宗 .design/registry.json，是背景資料層——畫布上完整呈現的仍只有一張圖。
//
// 兩道 fail-closed 防線（與 diagrams.json 同級的安全姿態）：
//   1. 寫入（serializeRegistry）：落盤前一定過 registry schema；不合就丟，絕不寫壞名簿。
//   2. 讀取（loadRegistry）：壞名簿檔一律忽略成空名冊、不丟例外——名簿壞掉不得害到畫圖
//      （畫圖絕不因名簿壞掉而失敗；畫圖上色純由 entityKey 決定，本就不諮詢名簿）。
//
// 名簿檔路徑是固定常數（.design/registry.json），不由不可信輸入拼出，故無路徑逃逸風險；
// 內容安全全靠 schema。實際落盤（兩階段寫入）由卷宗寫入層負責，本檔只產字串與讀字串。
// 決策 docs/decisions/2026-07-15-entity-registry.md。
import { SchemaValidationError, validate } from "jarvis-core/src/validate";
import { entityKeyOf, signatureOf, type Role, type Signature } from "./entitySignature";

/** 卷宗內名簿檔的固定相對路徑（與 diagrams.json 同級）。 */
export const REGISTRY_FILE = ".design/registry.json";

/** 名簿格式版本；目前恆為 1。 */
export const REGISTRY_VERSION = 1;

/** 一筆跨圖身分（與 registry.schema.json 的 entry 對應）。 */
export interface RegistryEntry {
  entityKey: string;
  displayName: string;
  role?: Role;
  signature: Signature;
}

/** loadRegistry 的結果：ok=false 代表名簿壞掉、已忽略（entities 空、reason 說明）。 */
export interface LoadedRegistry {
  ok: boolean;
  entities: RegistryEntry[];
  reason?: string;
}

/**
 * 從語意鍵與顯示名建一筆名冊條目（決定性）。entityKey 由 semanticKey 推導、正規化；
 * displayName 保留原樣（使用者叫它的名字，不正規化）；signature 由 entityKey＋role 算出。
 */
export function buildRegistryEntry(
  semanticKey: string,
  displayName: string,
  role?: Role,
): RegistryEntry {
  const entityKey = entityKeyOf(semanticKey);
  return {
    entityKey,
    displayName,
    ...(role === undefined ? {} : { role }),
    signature: signatureOf(entityKey, role),
  };
}

/**
 * 序列化成可落盤的名簿 JSON（決定性：entities 依 entityKey 排序）。落盤前一律過
 * registry schema——不合就丟 SchemaValidationError（fail-closed，絕不寫壞名簿）。
 */
export function serializeRegistry(entities: RegistryEntry[]): string {
  const sorted = [...entities].sort((a, b) => a.entityKey.localeCompare(b.entityKey));
  const doc = { version: REGISTRY_VERSION, entities: sorted };
  validate(doc, "registry"); // fail-closed：不合 schema 直接丟
  return JSON.stringify(doc, null, 2) + "\n";
}

/**
 * 讀名簿字串，一律 fail-closed：合法 → ok=true 帶回 entities；壞 JSON 或不合 schema →
 * ok=false、entities 空、reason 帶一句原因，絕不丟例外給呼叫端（壞名簿不得擋畫圖）。
 */
export function loadRegistry(text: string): LoadedRegistry {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, entities: [], reason: `名簿不是合法 JSON：${String((err as Error).message ?? err)}` };
  }
  try {
    const valid = validate<{ entities: RegistryEntry[] }>(parsed, "registry");
    return { ok: true, entities: valid.entities };
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      return { ok: false, entities: [], reason: `名簿不合格式：${err.message}` };
    }
    throw err;
  }
}
