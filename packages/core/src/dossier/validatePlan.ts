// validatePlan——第一階段全部驗證（純函式，回錯誤清單，空清單才准落盤）。直譯自
// dossier.py 的 _validate_all／_validate_cards／_validate_contradictions／
// _validate_decisions／_validate_open_challenges 與敘事段防清空守門。fail-closed：
// 任何一條不過就落進錯誤清單，呼叫端（commitPlan）見非空清單即整批不寫。
//
// 純函式化差異：dossier.py 的 write_dossier 以 raise 中止並讀磁碟；validatePlan 不丟
// 例外、不碰磁碟——session/card 的 schema 驗證錯誤原樣收進清單，敘事段防清空所需的
// 既有敘事快照由 plan.existingIntentNarrative 傳入（引擎讀盤後填）。
import { SchemaValidationError, validate } from "../validate";
import type { CatalogEntry, DossierWritePlan } from "./types";

const VALID_SEVERITIES: readonly string[] = ["low", "medium", "high"];
const VALID_AXES: readonly string[] = ["problemAndAudience", "userFlow", "businessValue"];
const CONTRADICTION_KEYS: readonly string[] = ["description", "resolved", "axis"];

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

// 自足的絕對路徑判斷（原用 node:path，但本檔要能進瀏覽器 bundle——T-25 組裝層
// 讓引擎在 app 裡呼叫 validatePlan，node:path 在瀏覽器是空殼、執行期才炸）。
// 語意對齊 path.win32.isAbsolute ∪ path.posix.isAbsolute：/、\、磁碟機字母開頭都算。
function isAbsolutePath(value: string): boolean {
  return /^([/\\]|[A-Za-z]:[/\\]?)/.test(value);
}

// 自足的 posix normalize（只為 ../ 逃逸判斷服務）：切段後解 "." 與 ".."，
// 開頭殘留的 ".." 即代表會逃出卷宗根。
function normalizeSegments(value: string): string {
  const out: string[] = [];
  for (const seg of value.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

// 路徑安全（O-1，純字串判斷，不碰磁碟）：拒絕絕對路徑與 ../ 逃逸。回錯誤訊息或 null。
// 註（T-25 審查 M2）：本函式不做 URL 解碼——%2e%2e 這類編碼字串會原樣落地成檔名的一部分，
// 不會被檔案系統解讀成 ..，故不構成逃逸；若未來有任何呼叫端先解碼再傳入，須在該端重驗。
function checkPathSafe(field: string, index: number, value: string): string | null {
  if (isAbsolutePath(value)) {
    return `diagrams[${index}].${field} 不得為絕對路徑：${JSON.stringify(value)}（違反 O-1 卷宗邊界）`;
  }
  const normalized = normalizeSegments(value);
  if (normalized === ".." || normalized.startsWith("../")) {
    return `diagrams[${index}].${field} 不得逃逸出卷宗目錄：${JSON.stringify(value)}（違反 O-1 卷宗邊界）`;
  }
  return null;
}

function validateCardsInto(cards: unknown[], errors: string[]): void {
  cards.forEach((card, i) => {
    try {
      validate(card, "card");
    } catch (err) {
      if (err instanceof SchemaValidationError) {
        errors.push(`cards[${i}]: ${err.message}`);
      } else {
        throw err;
      }
    }
  });
}

function validateContradictionsInto(contradictions: unknown[], errors: string[]): void {
  contradictions.forEach((c, i) => {
    if (c === null || typeof c !== "object") {
      errors.push(`contradictions[${i}] 必須是物件`);
      return;
    }
    const obj = c as Record<string, unknown>;
    if (!isNonEmptyString(obj.description)) {
      errors.push(`contradictions[${i}].description 必須是非空字串`);
    }
    if (!("resolved" in obj) || typeof obj.resolved !== "boolean") {
      errors.push(`contradictions[${i}].resolved 必須是布林值（true/false）`);
    }
    if ("axis" in obj && !VALID_AXES.includes(obj.axis as string)) {
      errors.push(`contradictions[${i}].axis 非法值：${JSON.stringify(obj.axis)}；可用：${VALID_AXES.join(", ")}`);
    }
    const extra = Object.keys(obj).filter((k) => !CONTRADICTION_KEYS.includes(k));
    if (extra.length > 0) {
      errors.push(`contradictions[${i}] 含未知欄位：${extra.sort().join(", ")}`);
    }
  });
}

function validateDecisionsInto(decisions: unknown[], errors: string[]): void {
  decisions.forEach((d, i) => {
    if (d === null || typeof d !== "object") {
      errors.push(`decisions[${i}] 必須是物件`);
      return;
    }
    const obj = d as Record<string, unknown>;
    for (const field of ["background", "options", "consequences"] as const) {
      if (!isNonEmptyString(obj[field])) {
        errors.push(`decisions[${i}].${field} 必須是非空字串（FR-36 三段結構）`);
      }
    }
  });
}

function validateOpenChallengesInto(challenges: unknown[], errors: string[]): void {
  challenges.forEach((c, i) => {
    if (c === null || typeof c !== "object") {
      errors.push(`openChallenges[${i}] 必須是物件`);
      return;
    }
    const obj = c as Record<string, unknown>;
    if (typeof obj.angle !== "string") {
      errors.push(`openChallenges[${i}].angle 必須是字串`);
    }
    if (!VALID_SEVERITIES.includes(obj.severity as string)) {
      errors.push(`openChallenges[${i}].severity 非法值：${JSON.stringify(obj.severity)}；可用：${VALID_SEVERITIES.join(", ")}`);
    }
    if (!("answered" in obj) || typeof obj.answered !== "boolean") {
      errors.push(`openChallenges[${i}].answered 必須是布林值（true/false）`);
    }
  });
}

function validateDiagramsInto(
  plan: DossierWritePlan,
  catalogById: Map<string, CatalogEntry>,
  errors: string[],
): void {
  const diagrams = plan.diagrams ?? [];
  diagrams.forEach((diag, i) => {
    if (!isNonEmptyString(diag.name)) {
      errors.push(`diagrams[${i}]：缺標題（FR-40，每張圖必帶標題）`);
    }
    // sceneFile 與 exports.svg 是必填非空——它們是舊模型 file/mermaid 的對應物，
    // dossier.py 原行為即缺失整批拒寫。缺 undefined 或空字串都算缺（exports 整個
    // undefined 時 exports?.svg 也是 undefined，一併防呆，不讓後面路徑檢查跳過而繞過）。
    if (!isNonEmptyString(diag.sceneFile)) {
      errors.push(`diagrams[${i}].sceneFile 為必填欄位且不得為空字串`);
    }
    if (!isNonEmptyString(diag.exports?.svg)) {
      errors.push(`diagrams[${i}].exports.svg 為必填欄位且不得為空字串`);
    }
    const pathFields: Array<[string, string | undefined]> = [
      ["sceneFile", diag.sceneFile],
      ["exports.svg", diag.exports?.svg],
      ["exports.png", diag.exports?.png],
      ["mermaidDraft", diag.mermaidDraft],
    ];
    for (const [field, value] of pathFields) {
      if (value === undefined || value === "") continue; // 缺/空已由上面必填檢查涵蓋
      const pathError = checkPathSafe(field, i, value);
      if (pathError !== null) errors.push(pathError);
    }
    const entry = catalogById.get(diag.catalogId);
    if (entry === undefined) {
      errors.push(`diagrams[${i}]：catalogId ${JSON.stringify(diag.catalogId)} 不在圖目錄中`);
      return;
    }
    if (entry.fidelity === "approximate") {
      const note = diag.approxNote || (entry.approxNote as string | undefined);
      if (!note) {
        errors.push(
          `diagrams[${i}]：catalogId ${JSON.stringify(diag.catalogId)} 忠實度為 approximate，但未提供 approxNote（ADR-12/FR-11）`,
        );
      }
    }
  });
}

// 敘事段防清空：帶 cards/contradictions 會觸發 intent.md 整份重渲染；此時沒帶 intentMd
// （或只帶空白），既有敘事段會被默默清空。既有敘事非空 → 整筆拒絕（fail-closed）。
function checkNarrativeWipe(plan: DossierWritePlan, errors: string[]): void {
  const structuredProvided = plan.cards !== undefined || plan.contradictions !== undefined;
  const intentMdMissing = !isNonEmptyString(plan.intentMd);
  if (structuredProvided && intentMdMissing && isNonEmptyString(plan.existingIntentNarrative)) {
    errors.push(
      "本次寫入帶了 cards/contradictions 但沒帶 intent_md，會把既有 intent.md 的敘事段默默清空；" +
        "intent_md 是整份重寫，請帶完整內容（含原敘事段）再送一次",
    );
  }
}

/**
 * 全部驗證，回錯誤清單（空清單＝可落盤）。純函式，不修改輸入、不碰磁碟、不丟例外。
 * 檢查：卡片 schema、矛盾／決策／質詰結構、敘事段防清空、圖檔標題（FR-40）與路徑安全
 * （O-1）、catalogId 存在、近似圖 approxNote（ADR-12）、session schema。
 */
export function validatePlan(plan: DossierWritePlan, catalog: CatalogEntry[]): string[] {
  const errors: string[] = [];

  if (plan.cards !== undefined) validateCardsInto(plan.cards, errors);
  if (plan.contradictions !== undefined) validateContradictionsInto(plan.contradictions, errors);
  if (plan.decisions !== undefined) validateDecisionsInto(plan.decisions, errors);
  if (plan.openChallenges !== undefined) validateOpenChallengesInto(plan.openChallenges, errors);

  checkNarrativeWipe(plan, errors);

  const catalogById = new Map(catalog.map((e) => [e.id, e]));
  validateDiagramsInto(plan, catalogById, errors);

  if (plan.session !== undefined) {
    try {
      validate(plan.session, "session");
    } catch (err) {
      if (err instanceof SchemaValidationError) {
        errors.push(`session: ${err.message}`);
      } else {
        throw err;
      }
    }
  }

  return errors;
}
