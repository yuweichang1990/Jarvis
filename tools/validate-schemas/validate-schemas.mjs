#!/usr/bin/env node
// T-04 驗收腳本：assets/schemas/ 下六份 schema 都要能被 ajv 以
// JSON Schema draft 2020-12 編譯通過。用法：node tools/validate-schemas/validate-schemas.mjs
// （或 npm run validate:schemas）。全過 exit 0；任何一份編譯失敗或份數不對 exit 1。

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const schemaDir = path.join(repoRoot, "assets", "schemas");

const EXPECTED_COUNT = 7;

function main() {
  let entries;
  try {
    entries = readdirSync(schemaDir);
  } catch (err) {
    console.error(`讀不到 schema 目錄 ${schemaDir}：${err.message}`);
    return 1;
  }

  const files = entries.filter((f) => f.endsWith(".schema.json")).sort();

  if (files.length === 0) {
    console.error(`${schemaDir} 下找不到任何 *.schema.json 檔`);
    return 1;
  }

  // strictRequired 關閉：既有 schema（card／catalog／session）用 if/then 表達
  // 條件必填時，required 的屬性名定義在外層 properties、不在 then 分支自己的
  // properties 裡——這是合法且慣用的 JSON Schema 寫法，Python 的 jsonschema
  // 驗證器（Draft202012Validator）也接受；ajv strict 模式只是額外的風格檢查，
  // 不代表 schema 本身不合法，故只關這一條、其餘 strict 檢查照舊開啟。
  const ajv = new Ajv2020({ strict: true, strictRequired: false });
  let failed = 0;

  for (const file of files) {
    const full = path.join(schemaDir, file);
    try {
      const schema = JSON.parse(readFileSync(full, "utf-8"));
      ajv.compile(schema);
      console.log(`OK    ${file}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL  ${file}: ${err.message}`);
    }
  }

  console.log(`\n共 ${files.length} 份 schema，${files.length - failed} 份通過、${failed} 份失敗。`);

  if (files.length !== EXPECTED_COUNT) {
    console.error(
      `預期 assets/schemas/ 恰有 ${EXPECTED_COUNT} 份 schema（session、card、catalog、` +
        `stage-guide、scene-digest、skeleton-draft、registry），實際 ${files.length} 份：${files.join(", ")}`
    );
    return 1;
  }

  return failed > 0 ? 1 : 0;
}

process.exit(main());
