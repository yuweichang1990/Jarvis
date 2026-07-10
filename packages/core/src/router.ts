// Router（決定性選圖路由器）——直譯自 src/jarvis/scripts/router.py（C-03 映射層）。
//
// 純函式：拿感知層吐出的結構化訊號（phase、intentCategory、axisMaturity）查規則表，
// first-match 命中即回一張主圖加至多兩張備案；全程不碰 LLM、不碰隨機（ADR-1）。
// 回傳一律是新物件（deep copy），不修改任何輸入。
//
// T-13 整合（已完成）：訊號驗證改呼叫共用的 `validate(signal, "session")`
// （packages/core/src/validate.ts，ajv 版全六份 schema，見 03-interfaces §3.5），
// 本檔不再自帶最小版 signal 驗證。SchemaValidationError 改由 validate.ts 匯出，
// 本檔從那裡 import 並原樣 re-export，避免 packages/core/src/index.ts 的
// `export *` barrel 檔對同名類別撞名（re-export 同一個 binding 不算衝突）。

import { validate } from "./validate";

// ---------------------------------------------------------------------------
// 型別（對照 assets/schemas/session.schema.json 與 catalog fixture）
// ---------------------------------------------------------------------------

export type Phase =
  | "intent_open"
  | "intent_clarify"
  | "capability_split"
  | "arch_design"
  | "arch_drilldown"
  | "ops";

export type IntentCategory =
  | "who_or_pain"
  | "user_flow"
  | "business_value"
  | "capability"
  | "structure"
  | "interaction"
  | "data"
  | "lifecycle"
  | "dependency"
  | "ops_concern"
  | "unclear";

export interface AxisMaturity {
  problemAndAudience: number;
  userFlow: number;
  businessValue: number;
}

// 感知層每輪吐出的結構化訊號；session.schema.json 允許的其餘欄位（完整 SessionState 才會帶）
// 列為選填，route() 不讀它們，只是允許 additionalProperties: false 通過。
export interface PerceptionSignal {
  phase: Phase;
  intentCategory: IntentCategory;
  axisMaturity: AxisMaturity;
  lastUserIntent?: string;
  dossier?: string;
  challengeConsent?: boolean;
  contradictions?: unknown[];
  cards?: unknown[];
  diagrams?: unknown[];
  challenges?: unknown[];
}

// 其餘欄位依 catalog.schema.json（router 不需要知道全部形狀，只認 id）。
export interface CatalogEntry {
  id: string;
  name: string;
  [key: string]: unknown;
}

export interface MaturityGate {
  axis: keyof AxisMaturity;
  gte: number;
}

export interface RuleWhen {
  phase: Phase;
  intentCategory?: IntentCategory[];
  maturityGate?: MaturityGate[];
}

export interface Rule {
  when: RuleWhen;
  primary: string;
  alternatives?: string[];
}

export interface RouteResult {
  primary: CatalogEntry;
  alternatives: CatalogEntry[];
}

// ---------------------------------------------------------------------------
// 例外類別
// ---------------------------------------------------------------------------

// 訊號不合 session schema（fail-closed）；類別定義住 validate.ts，本檔 re-export
// 維持既有 import 路徑相容（見檔頭整合說明）。
export { SchemaValidationError } from "./validate";

// 規則表結構不合法（id 不存在於 catalog、alternatives 超限、phase 非法列舉值等）。
// 任何一條規則不合法 → 整份規則表拒用（fail-closed）。
export class RouterRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RouterRuleError";
  }
}

// 訊號合法、規則表合法，但沒有任何規則命中。
export class NoRouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoRouteError";
  }
}

// ---------------------------------------------------------------------------
// 規則表結構驗證用的合法值清單（router 自己的規則表完整性檢查，非 signal schema 驗證）
// ---------------------------------------------------------------------------

const VALID_PHASES: readonly Phase[] = [
  "intent_open",
  "intent_clarify",
  "capability_split",
  "arch_design",
  "arch_drilldown",
  "ops",
];

// ---------------------------------------------------------------------------
// 輔助函式
// ---------------------------------------------------------------------------

// 把 catalog 陣列轉成 id → entry 的查詢表。
function buildCatalogIndex(catalog: readonly CatalogEntry[]): Map<string, CatalogEntry> {
  const index = new Map<string, CatalogEntry>();
  for (const entry of catalog) {
    index.set(entry.id, entry);
  }
  return index;
}

/**
 * 驗證整份規則表；任一條不合法就整份拒用，丟出 RouterRuleError。
 *
 * 檢查項目：
 * - when 本身必須存在、when.phase 必須是合法 Phase 列舉值
 * - primary 的 id 必須存在於 catalog
 * - alternatives 每個 id 必須存在於 catalog，且數量 ≤ 2
 *
 * 型別宣告雖限定 `Rule.when` 為必填，但執行期仍完整檢查——規則表可能來自尚未過
 * schema 驗證的 JSON 檔（assets/router-rules.json），型別系統擋不住實際缺欄位的
 * 資料（對照 Python 版 `rule.get("when", {})` 的防禦寫法）。整條規則缺 `when` 視同
 * phase 非法，一樣丟 RouterRuleError、附規則編號，不讓原生 TypeError 洩漏出去。
 */
function validateRules(
  rules: readonly Rule[],
  catalogIndex: ReadonlyMap<string, CatalogEntry>,
): void {
  rules.forEach((rule, i) => {
    const phase = rule.when?.phase;
    if (phase === undefined || !VALID_PHASES.includes(phase)) {
      throw new RouterRuleError(
        `規則 #${i}：when.phase ${JSON.stringify(phase)} 不是合法 Phase 值` +
          `（合法值：${[...VALID_PHASES].sort().join(", ")}）`,
      );
    }

    const primary = rule.primary;
    if (!catalogIndex.has(primary)) {
      throw new RouterRuleError(`規則 #${i}：primary id ${JSON.stringify(primary)} 不存在於 catalog`);
    }

    const alternatives = rule.alternatives ?? [];
    if (alternatives.length > 2) {
      throw new RouterRuleError(
        `規則 #${i}：alternatives 超過 2 條（實際 ${alternatives.length} 條）`,
      );
    }
    for (const altId of alternatives) {
      if (!catalogIndex.has(altId)) {
        throw new RouterRuleError(
          `規則 #${i}：alternatives 中的 id ${JSON.stringify(altId)} 不存在於 catalog`,
        );
      }
    }
  });
}

/**
 * 判斷單條規則的 when 條件是否與訊號匹配。
 *
 * 比對邏輯（按順序）：
 * 1. phase 必須完全相等。
 * 2. intentCategory（選填）：若有，signal 的 intentCategory 必須在清單裡（命中其一即可）。
 * 3. maturityGate（選填）：所有門檻都要滿足——signal.axisMaturity[axis] >= gte。
 */
function ruleMatches(signal: PerceptionSignal, when: RuleWhen): boolean {
  if (signal.phase !== when.phase) {
    return false;
  }

  const intentCats = when.intentCategory;
  if (intentCats !== undefined) {
    if (!intentCats.includes(signal.intentCategory)) {
      return false;
    }
  }

  const gates = when.maturityGate ?? [];
  for (const gate of gates) {
    const value = signal.axisMaturity[gate.axis] ?? 0;
    if (value < gate.gte) {
      return false;
    }
  }

  return true;
}

// ---------------------------------------------------------------------------
// 核心 API
// ---------------------------------------------------------------------------

/**
 * 決定性選圖純函式（映射層核心）。
 *
 * 步驟：
 * 1. 用 session schema 驗證 signal（不合法丟 SchemaValidationError，fail-closed）。
 * 2. 建立 catalog id 索引，驗證規則表結構（不合法丟 RouterRuleError，fail-closed）。
 * 3. 依序比對規則，命中即回（first-match）。
 * 4. 無命中丟 NoRouteError。
 *
 * 回傳新物件（deep copy），不修改任何輸入（rules、catalog、signal 皆不變）。
 * 同一輸入必同輸出——不碰 LLM、不碰隨機。
 */
export function route(
  signal: PerceptionSignal,
  rules: readonly Rule[],
  catalog: readonly CatalogEntry[],
): RouteResult {
  // 步驟 1：驗證 signal（呼叫共用 validate()，session schema 的必填欄位 = 路由器訊號三件套）
  const validatedSignal = validate<PerceptionSignal>(signal, "session");

  // 步驟 2：建立 catalog 索引並驗證規則
  const catalogIndex = buildCatalogIndex(catalog);
  validateRules(rules, catalogIndex);

  // 步驟 3：依序比對、first-match
  for (const rule of rules) {
    if (ruleMatches(validatedSignal, rule.when)) {
      const primaryEntry = catalogIndex.get(rule.primary);
      if (primaryEntry === undefined) {
        // 不應發生：validateRules 已保證 primary 存在於 catalog。防禦性保留。
        throw new RouterRuleError(`規則命中但 primary id ${JSON.stringify(rule.primary)} 查無 catalog 項目`);
      }
      const altIds = rule.alternatives ?? [];
      const alternatives = altIds.map((id) => {
        const entry = catalogIndex.get(id);
        if (entry === undefined) {
          throw new RouterRuleError(`規則命中但 alternatives id ${JSON.stringify(id)} 查無 catalog 項目`);
        }
        return structuredClone(entry);
      });
      return {
        primary: structuredClone(primaryEntry),
        alternatives,
      };
    }
  }

  // 步驟 4：無命中
  throw new NoRouteError(
    `無規則命中：phase=${JSON.stringify(validatedSignal.phase)}，` +
      `intentCategory=${JSON.stringify(validatedSignal.intentCategory)}`,
  );
}
