// T-15 對話紀律檢查器（FR-32；03-interfaces §3.6）。
// 行為對照 src/jarvis/scripts/check_transcript.py 的 R1–R4：
//   FR-1 ＝ R3（一輪至多一問，上限語意）、FR-3 ＝ 模式宣告禁語、
//   FR-4 ＝ R1（單輪圖名 >3）＋ R2（要求按名稱選圖）。
// 純函式、不丟例外；程式碼圍欄（```...```）內的文字一律不計入比對。
//
// 與正典簽名的已記錄偏差：第二參數除了圖名陣列，也接受「名稱→catalog id」對照表——
// R1 的原始語意是「不同『圖』數」而非「不同字串數」（中文名與英文 id 指同一張圖只算
// 一張，check_transcript.py 用 name_to_id 去重）。傳陣列時退化為逐字串各算一張。

import type { DisciplineViolation } from "./disciplineTypes";

export type { DisciplineViolation } from "./disciplineTypes";

const CODE_FENCE_RE = /```[\s\S]*?```/g;

const MAX_DIAGRAM_NAMES = 3;

/** 模式宣告禁語：自我指涉的「進入／切換」句式；不誤傷談產品內容時提到的「模式」一詞。 */
const MODE_ANNOUNCEMENT_PATTERNS: RegExp[] = [
  /(進入|切換到|切換至)[^，。？！\n]{0,10}(模式|階段)/,
  /現在(開始)?(進入|切換)/,
];

/** 按名稱選圖樣式（移植自 check_transcript.py 的 _R2_PATTERNS）。 */
const PICK_BY_NAME_PATTERNS: RegExp[] = [
  /(請|你)(從中)?(選|挑)一?(張|個|種)/,
  /你要哪一?張圖/,
  /請選擇.{0,20}圖/,
  /選哪.{0,5}圖/,
  /要哪.{0,5}圖/,
];

function stripCodeFences(text: string): string {
  return text.replace(CODE_FENCE_RE, "");
}

function toNameMap(catalogNames: string[] | Record<string, string>): Record<string, string> {
  if (Array.isArray(catalogNames)) {
    return Object.fromEntries(catalogNames.map((n) => [n, n]));
  }
  return catalogNames;
}

interface Span {
  start: number;
  end: number;
}

function overlapsAny(start: number, end: number, spans: Span[]): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

/** 找出 token 在 text 的所有出現區間；ASCII 用詞邊界，中文用逐位子字串。 */
function findOccurrences(token: string, text: string): Span[] {
  const spans: Span[] = [];
  // eslint-disable-next-line no-control-regex
  const isAscii = /^[\x00-\x7F]*$/.test(token);
  if (isAscii) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "g");
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      spans.push({ start: m.index, end: m.index + m[0].length });
    }
  } else {
    for (let i = text.indexOf(token); i !== -1; i = text.indexOf(token, i + 1)) {
      spans.push({ start: i, end: i + token.length });
    }
  }
  return spans;
}

/**
 * 圖名去重計數（H1 修法）：中文圖名彼此可能是子字串（真實案例：「元件圖」是
 * 「C4 元件圖（C3）」的子字串），故採「最長優先＋消耗區間」——名稱由長到短比對，
 * 命中後該字元區間標記為已消耗，較短名稱不得在已消耗區間內重複計數。
 */
function countDistinctDiagrams(text: string, nameMap: Record<string, string>): number {
  const tokens = Object.entries(nameMap).sort((a, b) => b[0].length - a[0].length);
  const consumed: Span[] = [];
  const hit = new Set<string>();
  for (const [token, canonical] of tokens) {
    for (const occ of findOccurrences(token, text)) {
      if (!overlapsAny(occ.start, occ.end, consumed)) {
        consumed.push(occ);
        hit.add(canonical);
      }
    }
  }
  return hit.size;
}

/** M2：問號計數前先排除引號（「」與“”）包住的引用區段——引用使用者的問句不是本輪的提問。 */
const QUOTED_SPAN_RE = /「[^」]*」|“[^”]*”/g;

/**
 * 檢查模型定稿回話的三條機械紀律。回傳違規清單，空陣列表示乾淨。
 * 三條都可機械判定，故 blocking 一律為 true（引擎攔下要求重寫至多一次）。
 */
export function checkDiscipline(
  reply: string,
  catalogNames: string[] | Record<string, string>,
): DisciplineViolation[] {
  const text = stripCodeFences(reply);
  const violations: DisciplineViolation[] = [];

  const questionCount = (text.replace(QUOTED_SPAN_RE, "").match(/[?？]/g) ?? []).length;
  if (questionCount >= 2) {
    violations.push({
      rule: "FR-1",
      detail: `問號數為 ${questionCount}，超過每輪單一問上限`,
      blocking: true,
    });
  }

  if (MODE_ANNOUNCEMENT_PATTERNS.some((p) => p.test(text))) {
    violations.push({
      rule: "FR-3",
      detail: "回話宣告了模式或階段切換（姿態改變應讓使用者自然感覺到，不宣告）",
      blocking: true,
    });
  }

  const nameMap = toNameMap(catalogNames);
  const distinct = countDistinctDiagrams(text, nameMap);
  if (distinct > MAX_DIAGRAM_NAMES) {
    violations.push({
      rule: "FR-4",
      detail: `單輪出現 ${distinct} 個不同圖名，超過 ${MAX_DIAGRAM_NAMES} 個上限（不丟菜單）`,
      blocking: true,
    });
  }

  if (PICK_BY_NAME_PATTERNS.some((p) => p.test(text))) {
    violations.push({
      rule: "FR-4",
      detail: "回話要求使用者按名稱選圖（選圖是系統的事，不是使用者的事）",
      blocking: true,
    });
  }

  return violations;
}
