// D6（T-26 掛帳收斂）：diagrams.json 的 mermaidDraft 欄位顯式化。
// 遷移轉入時把「原 .mmd 路徑」寫成顯式欄位，不再只靠「同 basename 的 .mmd 檔在磁碟上」
// 這種隱含慣例；欄位值必須過與鍵同級的正典路徑防線（safeMmdFile），不合規 fail-closed。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CatalogEntry } from "jarvis-core/src/dossier";
import {
  migrateDossier,
  MigrationError,
  parseManifest,
  serializeManifest,
  upgradeEntry,
  type MermaidConverter,
  type PersistedManifest,
} from "../../src/migration";
import { FakeMigrationFs } from "./fakeMigrationFs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const EXPENSE = resolve(REPO, "examples/expense-app");
const CATALOG: CatalogEntry[] = JSON.parse(readFileSync(resolve(REPO, "assets/catalog.json"), "utf8"));
const V1_MANIFEST_RAW = readFileSync(resolve(EXPENSE, ".design/diagrams.json"), "utf8");

const ROOT = "dossiers/expense-app";
const ENTRY = { catalogId: "er", name: "ER 圖", approxNote: null };

const convert: MermaidConverter = async ({ catalogId }) => ({
  scene: { type: "excalidraw", elements: [{ id: catalogId, type: "rectangle" }] },
  svg: `<svg>${catalogId}</svg>`,
});

function seedExpenseApp(fs: FakeMigrationFs): void {
  fs.seed(`${ROOT}/.design/diagrams.json`, V1_MANIFEST_RAW);
  for (const base of ["00-bridge", "er", "high-level-arch"]) {
    fs.seed(`${ROOT}/diagrams/${base}.mmd`, readFileSync(resolve(EXPENSE, `diagrams/${base}.mmd`), "utf8"));
  }
}

const manifestOf = (fs: FakeMigrationFs) => JSON.parse(fs.files.get(`${ROOT}/.design/diagrams.json`)!);

// ---------------------------------------------------------------------------
// parseManifest：選填欄位驗證（新舊 manifest 都要能讀）
// ---------------------------------------------------------------------------

describe("parseManifest — mermaidDraft 選填欄位驗證", () => {
  it("新 manifest：合法 mermaidDraft（正典 .mmd 路徑）原樣保留", () => {
    const raw = JSON.stringify({
      "diagrams/er.scene.json": { ...ENTRY, mermaidDraft: "diagrams/er.mmd" },
    });
    const m = parseManifest(raw);
    expect(m["diagrams/er.scene.json"].mermaidDraft).toBe("diagrams/er.mmd");
  });

  it("舊 manifest：沒有 mermaidDraft 欄位 → 照舊解析，欄位缺省（向後相容）", () => {
    const m = parseManifest(JSON.stringify({ "diagrams/er.scene.json": ENTRY }));
    expect(m["diagrams/er.scene.json"].catalogId).toBe("er");
    expect(m["diagrams/er.scene.json"].mermaidDraft).toBeUndefined();
    // 真實 v1 檔（expense-app fixture）也照舊可讀
    expect(Object.keys(parseManifest(V1_MANIFEST_RAW))).toHaveLength(3);
  });

  it("紅例：mermaidDraft 夾帶 ../ 逃逸或非正典 → 丟 MigrationError（fail-closed）", () => {
    const bad = (mermaidDraft: unknown) =>
      JSON.stringify({ "diagrams/er.scene.json": { ...ENTRY, mermaidDraft } });
    expect(() => parseManifest(bad("../../etc/passwd.mmd"))).toThrow(MigrationError);
    expect(() => parseManifest(bad("diagrams/../../secret.mmd"))).toThrow(MigrationError);
    expect(() => parseManifest(bad("/abs/path.mmd"))).toThrow(MigrationError);
    expect(() => parseManifest(bad("er.mmd"))).toThrow(MigrationError); // 缺 diagrams/ 前綴
    expect(() => parseManifest(bad("diagrams/er.scene.json"))).toThrow(MigrationError); // 非 .mmd 型
    expect(() => parseManifest(bad("flowchart TD\n  A-->B"))).toThrow(MigrationError); // 原文不是路徑
    expect(() => parseManifest(bad(42))).toThrow(MigrationError); // 型別不符
  });
});

// ---------------------------------------------------------------------------
// serializeManifest／upgradeEntry：欄位落盤與升級承接
// ---------------------------------------------------------------------------

describe("serializeManifest／upgradeEntry — mermaidDraft 落盤", () => {
  it("有 mermaidDraft 的條目序列化後帶欄位；沒有的條目形狀與舊版完全相同", () => {
    const m: PersistedManifest = {
      "diagrams/er.scene.json": { ...ENTRY, mermaidDraft: "diagrams/er.mmd" },
      "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: "近似" },
    };
    const parsed = JSON.parse(serializeManifest(m));
    expect(parsed["diagrams/er.scene.json"].mermaidDraft).toBe("diagrams/er.mmd");
    // 舊形狀條目：不帶 mermaidDraft 鍵（向後相容，不強塞 null）
    expect(parsed["diagrams/00-bridge.scene.json"]).toEqual({
      catalogId: "bridge",
      name: "開場橋接圖",
      approxNote: "近似",
    });
  });

  it("upgradeEntry：v1 條目升 v2 時把原 .mmd 鍵記入 mermaidDraft", () => {
    const before: PersistedManifest = { "diagrams/er.mmd": ENTRY };
    const after = upgradeEntry(before, "diagrams/er.mmd", "diagrams/er.scene.json");
    expect(after["diagrams/er.scene.json"].mermaidDraft).toBe("diagrams/er.mmd");
    expect(after["diagrams/er.mmd"]).toBeUndefined();
    expect(before["diagrams/er.mmd"]).toEqual(ENTRY); // 不可變：輸入未被改
  });
});

// ---------------------------------------------------------------------------
// migrateDossier 端到端：轉入後 manifest 顯式記錄原 .mmd 路徑
// ---------------------------------------------------------------------------

describe("migrateDossier — 轉入後 mermaidDraft 顯式落盤", () => {
  it("expense-app 三張轉入後，每條 v2 條目的 mermaidDraft 都指回原 .mmd", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    await migrateDossier({ root: ROOT, fs, catalog: CATALOG, convert });

    const m = manifestOf(fs);
    expect(m["diagrams/00-bridge.scene.json"].mermaidDraft).toBe("diagrams/00-bridge.mmd");
    expect(m["diagrams/er.scene.json"].mermaidDraft).toBe("diagrams/er.mmd");
    expect(m["diagrams/high-level-arch.scene.json"].mermaidDraft).toBe("diagrams/high-level-arch.mmd");
  });

  it("補升路徑（場景檔與 SVG 都在、只補 manifest）同樣寫入 mermaidDraft", async () => {
    const fs = new FakeMigrationFs();
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify({ "diagrams/er.mmd": ENTRY }, null, 2) + "\n");
    fs.seed(`${ROOT}/diagrams/er.mmd`, "erDiagram\n");
    fs.seed(`${ROOT}/diagrams/er.scene.json`, '{"already":"there"}\n');
    fs.seed(`${ROOT}/diagrams/er.svg`, "<svg>old</svg>");
    await migrateDossier({ root: ROOT, fs, catalog: CATALOG, convert });

    expect(manifestOf(fs)["diagrams/er.scene.json"].mermaidDraft).toBe("diagrams/er.mmd");
  });

  it("可重入：帶 mermaidDraft 的新 manifest 再跑一次 → 全跳過、位元不變", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    await migrateDossier({ root: ROOT, fs, catalog: CATALOG, convert });
    const bytesBefore = fs.files.get(`${ROOT}/.design/diagrams.json`);

    const result = await migrateDossier({ root: ROOT, fs, catalog: CATALOG, convert });
    expect(result.migrated).toEqual([]);
    expect(fs.files.get(`${ROOT}/.design/diagrams.json`)).toBe(bytesBefore);
  });
});
