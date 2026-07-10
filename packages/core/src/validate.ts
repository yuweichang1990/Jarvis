// Validate（schema 驗證）——重寫自 src/jarvis/scripts/lib/schema.py，驗證引擎換成 ajv
// （JSON Schema draft 2020-12），行為介面對照 docs/devplan-app-v1/03-interfaces.md §3.5。
//
// 所有「模型產出」與「檔案讀寫」的邊界都呼叫 validate()：六份 schema
// （session、card、catalog、stage-guide、scene-digest、skeleton-draft）在啟動時
// 全部編譯一次；驗證通過回傳 deep copy（不可變原則），失敗一律 fail-closed 丟
// SchemaValidationError——訊息只含違規的 JSON 路徑與欄位名，不回顯使用者資料值
// 或金鑰內容（ajv 預設錯誤訊息本就不嵌入資料值，只有 additionalProperties 額外
// 補上多餘欄位「名稱」以利除錯，欄位名不是資料值）。
//
// schema 檔位置：assets/schemas/（兩形態共用資產，見 02-components.md §5），本檔
// 用檔案系統直接讀取（Node 環境可跑，符合 T-13 對 packages/core 的要求；app 形態
// 的打包方式留待該任務處理，不在本檔範圍）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv";

export type SchemaName =
  | "session"
  | "card"
  | "catalog"
  | "stage-guide"
  | "scene-digest"
  | "skeleton-draft";

// 不合法資料一律 fail-closed；訊息含 schema 名、違規的 JSON 路徑與原因。
export class SchemaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaValidationError";
  }
}

const KNOWN_SCHEMAS: readonly SchemaName[] = [
  "session",
  "card",
  "catalog",
  "stage-guide",
  "scene-digest",
  "skeleton-draft",
];

function isKnownSchema(name: string): name is SchemaName {
  return (KNOWN_SCHEMAS as readonly string[]).includes(name);
}

const SCHEMA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../assets/schemas",
);

// strictRequired 關閉的理由與 tools/validate-schemas/validate-schemas.mjs 同一套（兩處
// 行為必須一致）：card／catalog schema 用 if/then 表達條件必填時，required 的屬性名
// 定義在外層 properties、不在 then 分支自己的 properties 裡——這是合法且慣用的 JSON
// Schema 寫法，Python 的 jsonschema 驗證器也接受；ajv strict 模式只是額外的風格檢查，
// 不代表 schema 本身不合法，故只關這一條、其餘 strict 檢查照舊開啟。
// allErrors 開啟：一次驗證把全部違規蒐集齊，不是抓到第一條就停（對照 Python 版
// iter_errors 逐條列出的行為）。
const ajv = new Ajv2020({ strict: true, strictRequired: false, allErrors: true });

const validators = new Map<SchemaName, ValidateFunction>();

function loadValidator(name: SchemaName): ValidateFunction {
  const cached = validators.get(name);
  if (cached !== undefined) {
    return cached;
  }
  const schemaPath = path.join(SCHEMA_DIR, `${name}.schema.json`);
  let schema: object;
  try {
    schema = JSON.parse(readFileSync(schemaPath, "utf-8"));
  } catch (err) {
    throw new SchemaValidationError(
      `schema 檔載入失敗 ${schemaPath}: ${(err as Error).message}`,
    );
  }
  const validateFn = ajv.compile(schema);
  validators.set(name, validateFn);
  return validateFn;
}

// 啟動時全部編譯一次（03-interfaces §3.5 前置條件）。任何一份編譯失敗就讓模組載入
// 直接炸掉——資料資產本身壞掉不該拖到第一次呼叫才發現。
for (const name of KNOWN_SCHEMAS) {
  loadValidator(name);
}

// 把 ajv 的 instancePath（如 "/axisMaturity/userFlow"、"/0/id"）轉成 Python 版慣用的
// JSON 路徑格式（如 "$.axisMaturity.userFlow"、"$[0].id"），維持兩形態訊息風格一致。
function toJsonPath(instancePath: string): string {
  const segments = instancePath
    .split("/")
    .filter((seg) => seg.length > 0)
    .map((seg) => seg.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (segments.length === 0) {
    return "$";
  }
  return (
    "$" +
    segments.map((seg) => (/^\d+$/.test(seg) ? `[${seg}]` : `.${seg}`)).join("")
  );
}

interface FlatError {
  path: string;
  message: string;
}

// additionalProperties 的預設訊息不含欄位名（只說「不准有多餘欄位」），補上多餘欄位
// 的「名稱」方便定位——欄位名不是使用者資料值，不違反「不回顯資料值」的要求。
function describeError(e: ErrorObject): FlatError {
  const jsonPath = toJsonPath(e.instancePath);
  let message = e.message ?? "驗證失敗";
  if (e.keyword === "additionalProperties") {
    const extra = (e.params as { additionalProperty?: string }).additionalProperty;
    if (extra) {
      message = `${message}（多餘欄位：${extra}）`;
    }
  }
  return { path: jsonPath, message };
}

function pathDepth(jsonPath: string): number {
  return jsonPath.split(/[.[]/).length;
}

const MAX_LISTED_ERRORS = 10;

// 把 ajv 的錯誤陣列排成「第一條在最前＋逐條列出」的多行訊息（對照 Python 版
// _format_errors）：第一行是 schema 名＋第一條錯的路徑與原因＋錯誤總數；超過一條
// 時逐條列出（各含 JSON 路徑），最多列 10 條、超過的部分只註明還剩幾條沒列。
function formatErrors(name: SchemaName, errors: ErrorObject[]): string {
  const flat = errors
    .map(describeError)
    .sort((a, b) => {
      const depthDiff = pathDepth(a.path) - pathDepth(b.path);
      return depthDiff !== 0 ? depthDiff : a.path.localeCompare(b.path);
    });

  const first = flat[0]!;
  const header = `${name}: ${first.path}: ${first.message}（共 ${flat.length} 條錯誤）`;
  if (flat.length === 1) {
    return header;
  }

  const shown = flat.slice(0, MAX_LISTED_ERRORS);
  const lines = shown.map((e, i) => `  ${i + 1}. ${e.path}: ${e.message}`);
  if (flat.length > shown.length) {
    lines.push(`  …另有 ${flat.length - shown.length} 條錯誤未列出`);
  }
  return [header, "全部錯誤如下：", ...lines].join("\n");
}

/**
 * 驗證資料是否符合指定的 schema，通過則回傳輸入的 deep copy（不可變原則：呼叫端
 * 拿到的與原件解耦）。失敗一律 fail-closed 丟 SchemaValidationError，不修補資料、
 * 不「修一修放行」——保底行為由各呼叫端決定（例如引擎退文字表格），不是本函式的事。
 */
export function validate<T = unknown>(data: unknown, name: SchemaName): T {
  if (!isKnownSchema(name)) {
    throw new SchemaValidationError(
      `未知的 schema 名稱 ${JSON.stringify(name)}；可用：${KNOWN_SCHEMAS.join(", ")}`,
    );
  }
  const validateFn = loadValidator(name);
  const ok = validateFn(data);
  if (!ok) {
    throw new SchemaValidationError(formatErrors(name, validateFn.errors ?? []));
  }
  return structuredClone(data) as T;
}
