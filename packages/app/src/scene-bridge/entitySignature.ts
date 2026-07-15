// 元件戶口名簿的視覺身分核心（F4；研究 09-1 戶口名簿／09-2 跨圖視覺身分）。
//
// 白話：這裡回答兩個問題，全部是純函式、不碰畫布——
//   1. 「這個節點跨圖是同一個誰？」→ entityKeyOf：從語意鍵（semanticKey）抽掉「哪張圖」
//      的部分，只留正規化後的節點名當跨圖身分鍵（entityKey）。
//   2. 「這個身分該穿什麼？」→ signatureOf：色由 entityKey 的穩定雜湊挑一格分類色盤，
//      形由 role（資料＝圓柱、外部系統＝虛線框、服務或元件＝圓角矩形）。
// 決定性：同輸入永遠同輸出、跨執行穩定（雜湊只吃字元碼，不碰 Date／Math.random），
// 所以同一個 entityKey 不管在哪張圖誕生，都得到同一套簽名（跨圖同裝的地基）。
//
// 決策 docs/decisions/2026-07-15-entity-registry.md。
import { SceneApplyError } from "./errors";

/** 選填角色：決定簽名形狀。資料／外部系統／服務或元件三類。 */
export type Role = "data" | "external" | "service";

/** 簽名形狀枚舉。cylinder＝圓柱、dashed-rect＝虛線框、rounded-rect＝圓角矩形。 */
export type Shape = "cylinder" | "dashed-rect" | "rounded-rect";

/** 視覺簽名：色票＋角色形狀（與 registry.schema.json 的 signature 物件對應）。 */
export interface Signature {
  color: string;
  shape: Shape;
}

// 分類色盤：直接取自 packages/app/src/ui/tokens.css 的第一層 primitives（藍/紅/綠/黃/灰
// 五個相異色相），不自創顏色。畫布元素是 canvas 繪製、吃不到 CSS 變數，故此處必須是
// 具體色碼；與 tokens.css 的耦合以本註解與各行對照鎖住（改 primitive 色碼要同步這裡）。
export const CATEGORY_PALETTE: readonly string[] = [
  "#2d6cdf", // --blue-600
  "#b3261e", // --red-700
  "#3d8a4e", // --green-600
  "#c7930a", // --yellow-600
  "#555555", // --gray-600
];

/** role → 形狀。無 role 時退回 rounded-rect（服務或元件＝最通用的元件形狀）。 */
export const SHAPE_BY_ROLE: Record<Role, Shape> = {
  data: "cylinder",
  external: "dashed-rect",
  service: "rounded-rect",
};

const DEFAULT_SHAPE: Shape = "rounded-rect";

/**
 * 推導的共用核心（決定性）：語意鍵格式是「catalogId/節點名」（見 aiMeta.ts）；
 * catalogId 就是「哪張圖」，抽掉它、對節點名正規化即為 entityKey。正規化：先 NFKC
 * 收斂全半形，再去頭尾空白，再一律小寫（ASCII 大小寫統一，讓 API／api 跨圖視為
 * 同一身分）。推不出（缺 catalogId 前綴、或節點名正規化後為空）回 undefined——
 * 由呼叫端決定要嚴格報錯（entityKeyOf）還是靜靜略過（tryEntityKeyOf）。
 */
function deriveEntityKey(semanticKey: string): string | undefined {
  const idx = semanticKey.indexOf("/");
  if (idx <= 0) return undefined;
  const entityKey = semanticKey.slice(idx + 1).normalize("NFKC").trim().toLowerCase();
  return entityKey.length === 0 ? undefined : entityKey;
}

/**
 * 從語意鍵推導跨圖身分鍵（決定性純函式）。fail-closed：缺 catalogId 前綴或節點名
 * 正規化後為空都丟 SceneApplyError。用在名簿建構這類「壞鍵就是錯、該當場攤開」的路徑。
 * 誕生上妝那種「有就好、沒有不強求」的裝飾路徑改用 tryEntityKeyOf，別讓它炸整批畫圖。
 */
export function entityKeyOf(semanticKey: string): string {
  const entityKey = deriveEntityKey(semanticKey);
  if (entityKey === undefined) {
    throw new SceneApplyError(
      `語意鍵推不出身分鍵（格式應為「catalogId/節點名」且節點名不得為空）：${semanticKey}`,
    );
  }
  return entityKey;
}

/**
 * 寬鬆版：推得出就回 entityKey，推不出回 undefined、絕不丟錯（決定性純函式）。
 * 給誕生上妝這類裝飾路徑用——簽名色是加分項，它的保底是「不上色」而非讓整張圖畫不出來
 * （同幽靈游標「換算不到就消失」的裝飾保底原則）。
 */
export function tryEntityKeyOf(semanticKey: string): string | undefined {
  return deriveEntityKey(semanticKey);
}

/**
 * 決定性字串雜湊（FNV-1a 32 位）。只吃 UTF-16 字元碼，跨執行、跨平台穩定；
 * 回傳非負 32 位整數。不用 Date／Math.random（那會破壞「同 entityKey 跨圖同色」）。
 */
export function stableHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** entityKey → 簽名色：穩定雜湊對分類色盤長度取模挑一格。決定性。 */
export function colorOf(entityKey: string): string {
  return CATEGORY_PALETTE[stableHash(entityKey) % CATEGORY_PALETTE.length];
}

/**
 * entityKey（＋選填 role）→ 視覺簽名。色只由 entityKey 決定（與 role 無關）；
 * 形由 role 決定，無 role 退回預設圓角矩形。同輸入永遠同輸出。
 */
export function signatureOf(entityKey: string, role?: Role): Signature {
  return {
    color: colorOf(entityKey),
    shape: role === undefined ? DEFAULT_SHAPE : SHAPE_BY_ROLE[role],
  };
}
