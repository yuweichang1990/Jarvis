import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scanRepo } from "./scanRepo";
import { UNTRUSTED_TEXT_ENTRIES, checkUntrustedTextEntries } from "./sanitizeEntries";

const REPO_ROOT = resolve(__dirname, "..", "..");

describe("no-bypass 登記表：涵蓋 spec 列出的五個不可信文字入口", () => {
  it("五個入口 id 一字不漏對應 02-components.md §3.5", () => {
    const ids = UNTRUSTED_TEXT_ENTRIES.map((e) => e.id);
    expect(ids).toEqual([
      "typed-input",
      "voice-input",
      "pasted-external-text",
      "scene-element-text",
      "screenshot-channel-gate",
    ]);
  });

  it("每個入口都指名了未來的收口檔案與函式名參考，且都有規格出處", () => {
    for (const entry of UNTRUSTED_TEXT_ENTRIES) {
      expect(entry.ownerFile.length).toBeGreaterThan(0);
      expect(entry.ownerSymbolHint.length).toBeGreaterThan(0);
      expect(entry.specRef.length).toBeGreaterThan(0);
    }
  });

  it("前三個入口（打字／語音／貼入長文）如實收斂到同一個呼叫點（runTurn）", () => {
    const collapsed = UNTRUSTED_TEXT_ENTRIES.filter((e) =>
      ["typed-input", "voice-input", "pasted-external-text"].includes(e.id),
    );
    for (const entry of collapsed) {
      expect(entry.ownerFile).toBe("packages/core/src/engine/index.ts");
      expect(entry.ownerSymbolHint).toBe("runTurn");
    }
  });

  it("後兩個入口（場景元素文字／截圖通道前置安檢）如實收斂到同一個呼叫點（readScene）", () => {
    const collapsed = UNTRUSTED_TEXT_ENTRIES.filter((e) =>
      ["scene-element-text", "screenshot-channel-gate"].includes(e.id),
    );
    for (const entry of collapsed) {
      expect(entry.ownerFile).toBe("packages/app/src/scene-bridge/index.ts");
      expect(entry.ownerSymbolHint).toBe("readScene");
    }
  });
});

describe("no-bypass 掃描器自我驗證：三種狀態的判定邏輯都要有牙齒", () => {
  it("腳手架階段（檔案只有 XXX_SCAFFOLD 匯出，尚未實作 runTurn）→ 全部 pending，不誤報", () => {
    const scaffoldFiles = [
      { path: "packages/core/src/engine/index.ts", content: `export const ENGINE_SCAFFOLD = true;` },
    ];
    const results = checkUntrustedTextEntries(scaffoldFiles);
    for (const id of ["typed-input", "voice-input", "pasted-external-text"]) {
      expect(results.find((r) => r.entryId === id)?.status).toBe("pending");
    }
  });

  it("檔案完全不存在（連腳手架都還沒建）→ 同樣是 pending，不是 violation", () => {
    const results = checkUntrustedTextEntries([]);
    for (const entry of UNTRUSTED_TEXT_ENTRIES) {
      expect(results.find((r) => r.entryId === entry.id)?.status).toBe("pending");
    }
  });

  it("合成一個『已實作 runTurn 卻沒接 sanitize』的壞模組 → 判為 violation", () => {
    const badFiles = [
      {
        path: "packages/core/src/engine/index.ts",
        content: `export function runTurn(state, input) {\n  return { reply: input.userText, signal: null, dossierWrites: [] };\n}`,
      },
    ];
    const results = checkUntrustedTextEntries(badFiles);
    for (const id of ["typed-input", "voice-input", "pasted-external-text"]) {
      const result = results.find((r) => r.entryId === id);
      expect(result?.status).toBe("violation");
    }
  });

  it("合成一個『import 了 sanitize 但從未呼叫』的偷懶模組 → 仍判為 violation（裝樣子擋不住）", () => {
    const lipServiceFiles = [
      {
        path: "packages/core/src/engine/index.ts",
        content: `import { sanitize } from "../sanitize";\nexport function runTurn(state, input) {\n  return { reply: input.userText, signal: null, dossierWrites: [] };\n}`,
      },
    ];
    const results = checkUntrustedTextEntries(lipServiceFiles);
    expect(results.find((r) => r.entryId === "typed-input")?.status).toBe("violation");
  });

  it("合成一個『已實作 runTurn 且正確接上 sanitize』的模組 → 判為 wired", () => {
    const goodFiles = [
      {
        path: "packages/core/src/engine/index.ts",
        content:
          `import { sanitize } from "../sanitize";\n` +
          `export function runTurn(state, input) {\n` +
          `  const cleaned = sanitize(input.userText);\n` +
          `  return { reply: cleaned.text, signal: null, dossierWrites: [] };\n` +
          `}`,
      },
    ];
    const results = checkUntrustedTextEntries(goodFiles);
    for (const id of ["typed-input", "voice-input", "pasted-external-text"]) {
      expect(results.find((r) => r.entryId === id)?.status).toBe("wired");
    }
  });

  it("【HIGH 回歸】函式名跟登記表的 ownerSymbolHint 不同、無腳手架標記、未接 sanitize → 仍判為 violation（不能靠改函式名矇混過關）", () => {
    // 這條測試鎖住 code-reviewer 抓到的 HIGH 發現：早期版本用「找不找得到 ownerSymbolHint
    // 指名的函式」當「還是不是腳手架」的判準，若真實實作者取了不同的函式名（這裡故意用
    // runDialogueTurn 而非登記表寫的 runTurn），一支已經在收使用者文字卻完全沒接 sanitize
    // 的真實模組會被誤判成「還是腳手架」而永遠停在 pending、永遠綠燈。現在的判準改成
    // 「腳手架標記是否還在」，跟函式叫什麼名字無關，這裡故意用不同名字＋無標記＋未接
    // sanitize，必須被抓到。
    const differentNameFiles = [
      {
        path: "packages/core/src/engine/index.ts",
        content: `export function runDialogueTurn(state, input) {\n  return { reply: input.userText, signal: null, dossierWrites: [] };\n}`,
      },
    ];
    const results = checkUntrustedTextEntries(differentNameFiles);
    for (const id of ["typed-input", "voice-input", "pasted-external-text"]) {
      expect(results.find((r) => r.entryId === id)?.status).toBe("violation");
    }
  });

  it("【HIGH 回歸】函式名跟登記表不同、無腳手架標記、但正確接上 sanitize → 判為 wired（函式名稱不影響判定）", () => {
    const differentNameGoodFiles = [
      {
        path: "packages/core/src/engine/index.ts",
        content:
          `import { sanitize } from "../sanitize";\n` +
          `export function runDialogueTurn(state, input) {\n` +
          `  const cleaned = sanitize(input.userText);\n` +
          `  return { reply: cleaned.text, signal: null, dossierWrites: [] };\n` +
          `}`,
      },
    ];
    const results = checkUntrustedTextEntries(differentNameGoodFiles);
    for (const id of ["typed-input", "voice-input", "pasted-external-text"]) {
      expect(results.find((r) => r.entryId === id)?.status).toBe("wired");
    }
  });

  it("readScene 同理：未接 sanitize 判為 violation，同時涵蓋場景元素文字與截圖通道兩個入口", () => {
    const badFiles = [
      {
        path: "packages/app/src/scene-bridge/index.ts",
        content: `export function readScene() {\n  return { nodes: [], edges: [], groups: [], meta: { elementCount: 0, truncated: false } };\n}`,
      },
    ];
    const results = checkUntrustedTextEntries(badFiles);
    expect(results.find((r) => r.entryId === "scene-element-text")?.status).toBe("violation");
    expect(results.find((r) => r.entryId === "screenshot-channel-gate")?.status).toBe("violation");
  });

  it("readScene 正確接上 sanitize → 場景元素文字與截圖通道兩個入口都判為 wired", () => {
    const goodFiles = [
      {
        path: "packages/app/src/scene-bridge/index.ts",
        content:
          `import { sanitize } from "../../../core/src/sanitize";\n` +
          `export function readScene() {\n` +
          `  const cleaned = sanitize("node text");\n` +
          `  return { nodes: [{ id: "n1", shape: "rectangle", text: cleaned.text, flags: cleaned.flags }], edges: [], groups: [], meta: { elementCount: 1, truncated: false } };\n` +
          `}`,
      },
    ];
    const results = checkUntrustedTextEntries(goodFiles);
    expect(results.find((r) => r.entryId === "scene-element-text")?.status).toBe("wired");
    expect(results.find((r) => r.entryId === "screenshot-channel-gate")?.status).toBe("wired");
  });
});

describe("no-bypass 對照目前真實原始碼樹（腳手架階段的誠實快照）", () => {
  it("目前 repo 裡沒有任何入口處於『已實作卻未接 sanitize』的 violation 狀態", () => {
    const files = [
      ...scanRepo(REPO_ROOT, "packages/core/src"),
      ...scanRepo(REPO_ROOT, "packages/app/src"),
    ];
    const results = checkUntrustedTextEntries(files);
    const violations = results.filter((r) => r.status === "violation");
    expect(violations).toEqual([]);
  });

  it("誠實記錄現況：五個入口全數 wired（2026-07-10 T-15 引擎與 T-17 場景層落地後）", () => {
    // 歷史：T-15／T-17 落地前這條記錄的是「五個入口都 pending」。兩個收口點
    // （engine/index.ts 的 runTurn 第一步、scene-bridge/index.ts 的 readScene）都已
    // 真實接上 sanitize，此後任何一個入口退回 pending 或 violation 都是回歸紅燈。
    const files = [
      ...scanRepo(REPO_ROOT, "packages/core/src"),
      ...scanRepo(REPO_ROOT, "packages/app/src"),
    ];
    const results = checkUntrustedTextEntries(files);
    expect(results).toHaveLength(5);
    for (const result of results) {
      expect(result.status, `${result.entryId}: ${result.detail}`).toBe("wired");
    }
  });
});
