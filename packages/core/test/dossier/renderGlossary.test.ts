// renderGlossaryMd Vitest 案例——FR-42 詞彙表（glossary.md 選填小節，新增功能，
// 無對應 pytest；改寫）。speculative=true 標「（推測）」。
import { describe, expect, it } from "vitest";
import { renderGlossaryMd } from "../../src/dossier";

const ROOT = "/dossier";

describe("renderGlossaryMd - FR-42 詞彙表", () => {
  it("無 glossary → 回傳 null（不產生 glossary.md）", () => {
    expect(renderGlossaryMd({ dossierRoot: ROOT })).toBeNull();
    expect(renderGlossaryMd({ dossierRoot: ROOT, glossary: [] })).toBeNull();
  });

  it("有 glossary → golden：推測項標「（推測）」，已確認項不標", () => {
    const md = renderGlossaryMd({
      dossierRoot: ROOT,
      glossary: [
        { term: "一本帳", meaning: "全家共用的同一份帳本", speculative: true },
        { term: "快記", meaning: "三秒內記完一筆", speculative: false },
      ],
    });
    const expected =
      ["# 詞彙表", "", "- **一本帳**：全家共用的同一份帳本（推測）", "- **快記**：三秒內記完一筆"].join("\n") + "\n";
    expect(md).toBe(expected);
  });
});
