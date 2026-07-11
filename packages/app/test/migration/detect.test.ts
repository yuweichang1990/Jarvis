// T-26 純函式測試：v1 條目偵測、manifest 解析與序列化、路徑推導。
// 讀真檔（examples/expense-app/.design/diagrams.json）當 fixture，不碰畫布、不碰 AI。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  detectV1Entries,
  MigrationError,
  parseManifest,
  sceneFileForMmd,
  serializeManifest,
  svgForMmd,
  type PersistedManifest,
} from "../../src/migration";

const HERE = dirname(fileURLToPath(import.meta.url));
const EXPENSE = resolve(HERE, "../../../../examples/expense-app");
const V1_MANIFEST_RAW = readFileSync(resolve(EXPENSE, ".design/diagrams.json"), "utf8");

describe("parseManifest — 邊界輸入驗證（fail-closed）", () => {
  it("解析真實 v1 diagrams.json，三條都在", () => {
    const m = parseManifest(V1_MANIFEST_RAW);
    expect(Object.keys(m).sort()).toEqual([
      "diagrams/00-bridge.mmd",
      "diagrams/er.mmd",
      "diagrams/high-level-arch.mmd",
    ]);
    expect(m["diagrams/00-bridge.mmd"].catalogId).toBe("bridge");
    expect(m["diagrams/00-bridge.mmd"].approxNote).toBe("無原生橋接圖型別，以 4 欄 flowchart 近似");
    expect(m["diagrams/er.mmd"].approxNote).toBeNull();
  });

  it("非 JSON → 丟 MigrationError", () => {
    expect(() => parseManifest("{ not json")).toThrow(MigrationError);
  });

  it("條目缺 catalogId / name（型別不符）→ 丟 MigrationError", () => {
    expect(() => parseManifest(JSON.stringify({ "diagrams/a.mmd": { name: "x" } }))).toThrow(MigrationError);
    expect(() => parseManifest(JSON.stringify({ "diagrams/a.mmd": { catalogId: 1, name: "x" } }))).toThrow(MigrationError);
  });

  it("頂層不是物件 → 丟 MigrationError", () => {
    expect(() => parseManifest("[]")).toThrow(MigrationError);
  });

  it("C1：鍵夾帶 ../ 逃逸或非正典（缺 diagrams/ 前綴、多層）→ 丟 MigrationError", () => {
    const entry = { catalogId: "er", name: "x", approxNote: null };
    expect(() => parseManifest(JSON.stringify({ "../../etc/passwd.scene.json": entry }))).toThrow(MigrationError);
    expect(() => parseManifest(JSON.stringify({ "diagrams/../../secret.mmd": entry }))).toThrow(MigrationError);
    expect(() => parseManifest(JSON.stringify({ "er.mmd": entry }))).toThrow(MigrationError); // 缺前綴
    expect(() => parseManifest(JSON.stringify({ "diagrams/sub/x.mmd": entry }))).toThrow(MigrationError); // 多層
    expect(() => parseManifest(JSON.stringify({ "diagrams/x.png": entry }))).toThrow(MigrationError); // 非圖檔型
  });
});

describe("detectV1Entries — 只認 .mmd 為鍵的舊條目", () => {
  it("真實 v1 manifest → 回三條，鍵皆 .mmd、附 catalogId 與出生註記", () => {
    const entries = detectV1Entries(parseManifest(V1_MANIFEST_RAW));
    expect(entries.map((e) => e.catalogId).sort()).toEqual(["bridge", "er", "high-level-arch"]);
    expect(entries.every((e) => e.key.endsWith(".mmd"))).toBe(true);
    const bridge = entries.find((e) => e.catalogId === "bridge")!;
    expect(bridge.approxNote).toBe("無原生橋接圖型別，以 4 欄 flowchart 近似");
  });

  it("全 v2 manifest（鍵為 .scene.json）→ 回空陣列（可重入：無事可做）", () => {
    const v2: PersistedManifest = {
      "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: null },
    };
    expect(detectV1Entries(v2)).toEqual([]);
  });

  it("混合狀態 → 只回還沒遷移的 .mmd 條目", () => {
    const mixed: PersistedManifest = {
      "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: null },
      "diagrams/er.mmd": { catalogId: "er", name: "ER 圖", approxNote: null },
    };
    const entries = detectV1Entries(mixed);
    expect(entries).toHaveLength(1);
    expect(entries[0].key).toBe("diagrams/er.mmd");
  });
});

describe("路徑推導 — .mmd → 場景檔／SVG", () => {
  it("sceneFileForMmd 換副檔名為 .scene.json", () => {
    expect(sceneFileForMmd("diagrams/00-bridge.mmd")).toBe("diagrams/00-bridge.scene.json");
  });
  it("svgForMmd 換副檔名為 .svg", () => {
    expect(svgForMmd("diagrams/er.mmd")).toBe("diagrams/er.svg");
  });
});

describe("serializeManifest — 與 dossier-writer 落盤格式一致（鍵排序、approxNote ?? null）", () => {
  it("鍵字母序、值為 {catalogId,name,approxNote}、兩空格縮排、結尾換行", () => {
    const m: PersistedManifest = {
      "diagrams/er.scene.json": { catalogId: "er", name: "ER 圖", approxNote: null },
      "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: "近似" },
    };
    const out = serializeManifest(m);
    expect(out.endsWith("\n")).toBe(true);
    const parsed = JSON.parse(out);
    // 鍵排序：00-bridge 在 er 之前
    expect(Object.keys(parsed)).toEqual(["diagrams/00-bridge.scene.json", "diagrams/er.scene.json"]);
    expect(parsed["diagrams/00-bridge.scene.json"]).toEqual({
      catalogId: "bridge",
      name: "開場橋接圖",
      approxNote: "近似",
    });
    expect(parsed["diagrams/er.scene.json"].approxNote).toBeNull();
    expect(out).toBe(JSON.stringify(parsed, null, 2) + "\n");
  });
});
