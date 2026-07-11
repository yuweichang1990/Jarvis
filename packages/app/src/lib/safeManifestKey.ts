// 共用小工具：把「來自 diagrams.json 的鍵」收斂成卷宗內安全的正典路徑（跨 T-23 檔案櫃與
// T-26 遷移共用；原為 FileCabinetModel 的 safeSceneFile，抽出去重）。
//
// 為什麼要這道關（O-1 紅線）：diagrams.json 的鍵是外部檔案內容、不可信，可能夾帶 `../`
// 想讀寫卷宗外的檔。做法：先取基名（basename 剝掉任何路徑前綴）→ 依副檔名取 base → 擋掉
// 空、`.`、`..` 與含分隔符的 base → 用 base 重建正典路徑，再與原始鍵「嚴格相等」比對。
// 唯有原鍵本來就是正典形狀才通過；任何逃逸或非正典寫法一律回 null（fail-closed）。呼叫端
// 只能用「重建後的安全路徑」做後續 I/O——原始鍵絕不進入檔案系統呼叫。

const DIAGRAMS_PREFIX = "diagrams/";
const SCENE_SUFFIX = ".scene.json";
const MMD_SUFFIX = ".mmd";

/** 取基名（只切 `/`；含 `\\` 的逃逸由 isSafeBase 的分隔符檢查擋下）。 */
function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(i + 1);
}

/** base 是否安全：非空、非 `.`／`..`、不含路徑分隔符。 */
function isSafeBase(base: string): boolean {
  return base !== "" && base !== "." && base !== ".." && !base.includes("/") && !base.includes("\\");
}

/** 依副檔名把鍵收斂成正典路徑 `diagrams/<base><suffix>`；不合規回 null。 */
function canonicalizeKey(key: string, suffix: string): string | null {
  const name = basename(key);
  if (!name.endsWith(suffix)) return null;
  const base = name.slice(0, -suffix.length);
  if (!isSafeBase(base)) return null;
  const canonical = `${DIAGRAMS_PREFIX}${base}${suffix}`;
  return canonical === key ? canonical : null;
}

/** `.scene.json` 型正典化（T-23 檔案櫃用；行為與原 safeSceneFile 一致）；不合規回 null。 */
export function safeSceneFile(key: string): string | null {
  return canonicalizeKey(key, SCENE_SUFFIX);
}

/** `.mmd` 型正典化（T-26 遷移用，v1 條目鍵）；不合規回 null。 */
export function safeMmdFile(key: string): string | null {
  return canonicalizeKey(key, MMD_SUFFIX);
}

/** 任一正典型（`.mmd` 或 `.scene.json`）；兩者皆不合則 null。 */
export function safeManifestKey(key: string): string | null {
  return safeSceneFile(key) ?? safeMmdFile(key);
}
