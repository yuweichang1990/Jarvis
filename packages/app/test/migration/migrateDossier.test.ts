// T-26 遷移流程測試：以 expense-app 三張真 .mmd 為案例。importMermaid 的轉換結果與
// 檔案系統都以假件注入（真 mermaid 解析需瀏覽器 DOM，留 e2e，比照 T-17）。重點涵蓋
// 三條轉入成功、approxNote 出生紀錄保留（FR-11、FR-24）、非原生原地不動、可重入
// （斷點續跑、已成檔案不重做）、原檔位元組不變（O-1）。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalizeScene } from "jarvis-core/src/dossier";
import type { CatalogEntry } from "jarvis-core/src/dossier";
import {
  migrateDossier,
  MigrationError,
  writeAtomic,
  type MermaidConverter,
  type MigrationDeps,
} from "../../src/migration";
import { FakeMigrationFs } from "./fakeMigrationFs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const EXPENSE = resolve(REPO, "examples/expense-app");
const CATALOG: CatalogEntry[] = JSON.parse(readFileSync(resolve(REPO, "assets/catalog.json"), "utf8"));

const ROOT = "dossiers/expense-app";
const MMD = {
  bridge: readFileSync(resolve(EXPENSE, "diagrams/00-bridge.mmd"), "utf8"),
  er: readFileSync(resolve(EXPENSE, "diagrams/er.mmd"), "utf8"),
  arch: readFileSync(resolve(EXPENSE, "diagrams/high-level-arch.mmd"), "utf8"),
};
const V1_MANIFEST_RAW = readFileSync(resolve(EXPENSE, ".design/diagrams.json"), "utf8");
const PNG_BYTES = "PNG\r\n\n-fake-bytes";

/** 種入卷宗首開時磁碟上已有的檔（v1 manifest、三張 .mmd、兩張 .png）。 */
function seedExpenseApp(fs: FakeMigrationFs): void {
  fs.seed(`${ROOT}/.design/diagrams.json`, V1_MANIFEST_RAW);
  fs.seed(`${ROOT}/diagrams/00-bridge.mmd`, MMD.bridge);
  fs.seed(`${ROOT}/diagrams/er.mmd`, MMD.er);
  fs.seed(`${ROOT}/diagrams/high-level-arch.mmd`, MMD.arch);
  fs.seed(`${ROOT}/diagrams/00-bridge.png`, PNG_BYTES);
  fs.seed(`${ROOT}/diagrams/high-level-arch.png`, PNG_BYTES);
}

/** 假 importMermaid 轉換器：記錄呼叫，依 catalogId 回傳可辨識的場景與 SVG。 */
function makeConverter(sceneFor?: (catalogId: string) => unknown): {
  convert: MermaidConverter;
  calls: Array<{ mmd: string; catalogId: string }>;
  scenes: Map<string, unknown>;
} {
  const calls: Array<{ mmd: string; catalogId: string }> = [];
  const scenes = new Map<string, unknown>();
  const convert: MermaidConverter = async ({ mmd, catalogId }) => {
    calls.push({ mmd, catalogId });
    const scene = sceneFor
      ? sceneFor(catalogId)
      : { type: "excalidraw", elements: [{ id: catalogId, type: "rectangle", text: catalogId }] };
    scenes.set(catalogId, scene);
    return { scene, svg: `<svg>${catalogId}</svg>` };
  };
  return { convert, calls, scenes };
}

function makeDeps(fs: FakeMigrationFs, convert: MermaidConverter): MigrationDeps {
  return { root: ROOT, fs, catalog: CATALOG, convert };
}

const manifestOf = (fs: FakeMigrationFs) => JSON.parse(fs.files.get(`${ROOT}/.design/diagrams.json`)!);

// ---------------------------------------------------------------------------
// Happy path：三張原生圖全數轉入
// ---------------------------------------------------------------------------

describe("migrateDossier — expense-app 三張原生圖轉入", () => {
  it("三條轉入成功：場景檔＋SVG 落地、manifest 升為 v2、convert 帶對的 .mmd 與 catalogId", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    const { convert, calls } = makeConverter();

    const result = await migrateDossier(makeDeps(fs, convert));

    expect(result.migrated.sort()).toEqual([
      "diagrams/00-bridge.scene.json",
      "diagrams/er.scene.json",
      "diagrams/high-level-arch.scene.json",
    ]);
    expect(result.deferred).toEqual([]);

    // 每張圖都拿到自己的 .mmd 原文與正確 catalogId
    expect(calls).toHaveLength(3);
    expect(calls.find((c) => c.catalogId === "bridge")!.mmd).toBe(MMD.bridge);
    expect(calls.find((c) => c.catalogId === "er")!.mmd).toBe(MMD.er);
    expect(calls.find((c) => c.catalogId === "high-level-arch")!.mmd).toBe(MMD.arch);

    // 場景檔與 SVG 落地
    expect(fs.files.get(`${ROOT}/diagrams/00-bridge.svg`)).toBe("<svg>bridge</svg>");
    expect(fs.files.has(`${ROOT}/diagrams/er.scene.json`)).toBe(true);

    // manifest 三條都升 v2（鍵為 .scene.json）
    const m = manifestOf(fs);
    expect(Object.keys(m).sort()).toEqual([
      "diagrams/00-bridge.scene.json",
      "diagrams/er.scene.json",
      "diagrams/high-level-arch.scene.json",
    ]);
  });

  it("approxNote 出生紀錄跨遷移保留（FR-11、FR-24）", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    const { convert } = makeConverter();
    await migrateDossier(makeDeps(fs, convert));

    const m = manifestOf(fs);
    expect(m["diagrams/00-bridge.scene.json"].approxNote).toBe("無原生橋接圖型別，以 4 欄 flowchart 近似");
    expect(m["diagrams/er.scene.json"].approxNote).toBeNull();
    expect(m["diagrams/00-bridge.scene.json"].catalogId).toBe("bridge");
    expect(m["diagrams/00-bridge.scene.json"].name).toBe("開場橋接圖");
  });

  it("場景檔為規範化序列化（剝揮發欄位、versionNonce 歸一）＝canonicalizeScene", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    const raw = () => ({
      type: "excalidraw",
      elements: [{ id: "n1", type: "rectangle", text: "記一筆", versionNonce: 987654, updated: 42, isDeleted: false }],
      appState: { viewBackgroundColor: "#fff" },
    });
    const { convert, scenes } = makeConverter(raw);
    await migrateDossier(makeDeps(fs, convert));

    const written = fs.files.get(`${ROOT}/diagrams/er.scene.json`);
    expect(written).toBe(canonicalizeScene(scenes.get("er")));
    expect(written).not.toContain("updated");
  });

  it("兩階段落盤：先寫 .jarvis-tmp 再逐一改名，最終無暫存殘留", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    await migrateDossier(makeDeps(fs, makeConverter().convert));

    expect(fs.writeCalls.every((p) => p.endsWith(".jarvis-tmp"))).toBe(true);
    expect(fs.renameCalls.every((r) => r.from.endsWith(".jarvis-tmp") && !r.to.endsWith(".jarvis-tmp"))).toBe(true);
    expect([...fs.files.keys()].some((p) => p.endsWith(".jarvis-tmp"))).toBe(false);
    expect(fs.staging.size).toBe(0);
  });

  it("原始 .mmd 與 .png 位元組不變（O-1：不侵犯既有檔）", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    await migrateDossier(makeDeps(fs, makeConverter().convert));

    expect(fs.files.get(`${ROOT}/diagrams/00-bridge.mmd`)).toBe(MMD.bridge);
    expect(fs.files.get(`${ROOT}/diagrams/er.mmd`)).toBe(MMD.er);
    expect(fs.files.get(`${ROOT}/diagrams/high-level-arch.mmd`)).toBe(MMD.arch);
    expect(fs.files.get(`${ROOT}/diagrams/00-bridge.png`)).toBe(PNG_BYTES);
    // 遷移只新增檔案與更新 .design/，從不寫 .mmd／.png 路徑
    expect(fs.writeCalls.some((p) => p.includes(".mmd") || p.includes(".png"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 非原生圖：原地不動，列「待對談中重畫」
// ---------------------------------------------------------------------------

describe("migrateDossier — 非原生圖型不自動轉", () => {
  it("journey（非五種原生）留在 v1、列入 deferred、不呼叫 convert", async () => {
    const fs = new FakeMigrationFs();
    const manifest = {
      "diagrams/journey.mmd": { catalogId: "journey", name: "使用者旅程圖", approxNote: null },
      "diagrams/er.mmd": { catalogId: "er", name: "ER 圖", approxNote: null },
    };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(manifest, null, 2) + "\n");
    fs.seed(`${ROOT}/diagrams/journey.mmd`, "journey\n  title 記帳\n");
    fs.seed(`${ROOT}/diagrams/er.mmd`, MMD.er);
    const { convert, calls } = makeConverter();

    const result = await migrateDossier(makeDeps(fs, convert));

    expect(result.deferred).toHaveLength(1);
    expect(result.deferred[0].key).toBe("diagrams/journey.mmd");
    expect(result.deferred[0].catalogId).toBe("journey");
    expect(result.migrated).toEqual(["diagrams/er.scene.json"]);
    // journey 沒被 convert；只有 er 被轉
    expect(calls.map((c) => c.catalogId)).toEqual(["er"]);
    // journey 條目在 manifest 裡仍是 .mmd 鍵、原地不動
    expect(manifestOf(fs)["diagrams/journey.mmd"]).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 可重入：斷點續跑、已成檔案不重做
// ---------------------------------------------------------------------------

describe("migrateDossier — 可重入（斷點續跑、原檔不變）", () => {
  it("第二張（er）寫入失敗 → 丟錯、er 回滾不留半成品、bridge 已成、high 未動", async () => {
    const fs = new FakeMigrationFs({ failWriteContaining: "er.scene.json" });
    seedExpenseApp(fs);
    const { convert, calls } = makeConverter();

    await expect(migrateDossier(makeDeps(fs, convert))).rejects.toBeInstanceOf(MigrationError);

    // bridge（第一張，排序在前）已成功落地並升 v2
    expect(fs.files.has(`${ROOT}/diagrams/00-bridge.scene.json`)).toBe(true);
    // er 整批回滾：場景檔不存在、無 .jarvis-tmp 殘留
    expect(fs.files.has(`${ROOT}/diagrams/er.scene.json`)).toBe(false);
    expect([...fs.files.keys()].some((p) => p.endsWith(".jarvis-tmp"))).toBe(false);
    // manifest 停在合法混合狀態：bridge 升 v2，er／high 仍 v1
    const m = manifestOf(fs);
    expect(m["diagrams/00-bridge.scene.json"]).toBeDefined();
    expect(m["diagrams/er.mmd"]).toBeDefined();
    expect(m["diagrams/high-level-arch.mmd"]).toBeDefined();
    // high-level-arch 在 er 失敗後未再嘗試（fail-closed 中止）
    expect(calls.map((c) => c.catalogId)).not.toContain("high-level-arch");
  });

  it("重跑從斷點接續：bridge 不重做（convert 不再被呼叫）、er 與 high 補齊、原檔位元不變", async () => {
    const fs = new FakeMigrationFs({ failWriteContaining: "er.scene.json" });
    seedExpenseApp(fs);
    await expect(migrateDossier(makeDeps(fs, makeConverter().convert))).rejects.toBeInstanceOf(MigrationError);

    // 清除故障、換新轉換器重跑同一顆磁碟
    fs.fail = {};
    const { convert: convert2, calls: calls2 } = makeConverter();
    const result = await migrateDossier(makeDeps(fs, convert2));

    // bridge 已是 v2 → 這次不再 convert（已成檔案不重做）
    expect(calls2.map((c) => c.catalogId).sort()).toEqual(["er", "high-level-arch"]);
    expect(result.migrated.sort()).toEqual(["diagrams/er.scene.json", "diagrams/high-level-arch.scene.json"]);
    expect(result.skipped).toEqual(["diagrams/00-bridge.scene.json"]);

    // 三張全部就位
    const m = manifestOf(fs);
    expect(Object.keys(m).sort()).toEqual([
      "diagrams/00-bridge.scene.json",
      "diagrams/er.scene.json",
      "diagrams/high-level-arch.scene.json",
    ]);
    // 原檔位元不變
    expect(fs.files.get(`${ROOT}/diagrams/er.mmd`)).toBe(MMD.er);
    expect(fs.files.get(`${ROOT}/diagrams/00-bridge.mmd`)).toBe(MMD.bridge);
  });

  it("條目仍 .mmd 但場景檔與 SVG 都在磁碟 → 不重轉、只補升 manifest（已成檔案不重做）", async () => {
    const fs = new FakeMigrationFs();
    const manifest = { "diagrams/er.mmd": { catalogId: "er", name: "ER 圖", approxNote: null } };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(manifest, null, 2) + "\n");
    fs.seed(`${ROOT}/diagrams/er.mmd`, MMD.er);
    fs.seed(`${ROOT}/diagrams/er.scene.json`, '{"already":"there"}\n'); // 前次已產出的場景檔
    fs.seed(`${ROOT}/diagrams/er.svg`, "<svg>old</svg>"); // SVG 也在（M1：兩者都在才跳過）
    const { convert, calls } = makeConverter();

    const result = await migrateDossier(makeDeps(fs, convert));

    expect(calls).toHaveLength(0); // 不重跑 convert
    expect(result.skipped).toEqual(["diagrams/er.scene.json"]);
    expect(result.migrated).toEqual([]);
    // manifest 升為 v2 鍵、承接 catalogId
    const m = manifestOf(fs);
    expect(m["diagrams/er.scene.json"].catalogId).toBe("er");
    expect(m["diagrams/er.mmd"]).toBeUndefined();
    // 既有場景檔與 SVG 位元不變（沒被重寫）
    expect(fs.files.get(`${ROOT}/diagrams/er.scene.json`)).toBe('{"already":"there"}\n');
    expect(fs.files.get(`${ROOT}/diagrams/er.svg`)).toBe("<svg>old</svg>");
  });

  it("M1：場景檔在但 SVG 不在 → 重出（convert 被呼叫、SVG 補上、場景檔一起重寫）", async () => {
    const fs = new FakeMigrationFs();
    const manifest = { "diagrams/er.mmd": { catalogId: "er", name: "ER 圖", approxNote: null } };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(manifest, null, 2) + "\n");
    fs.seed(`${ROOT}/diagrams/er.mmd`, MMD.er);
    fs.seed(`${ROOT}/diagrams/er.scene.json`, '{"stale":"scene"}\n'); // 場景檔在，但沒 SVG
    const { convert, calls } = makeConverter();

    const result = await migrateDossier(makeDeps(fs, convert));

    expect(calls.map((c) => c.catalogId)).toEqual(["er"]); // 重轉
    expect(result.migrated).toEqual(["diagrams/er.scene.json"]);
    expect(fs.files.get(`${ROOT}/diagrams/er.svg`)).toBe("<svg>er</svg>"); // SVG 補上
  });

  it("全部遷移完再跑一次：全跳過、convert 零呼叫、檔案位元不變", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    await migrateDossier(makeDeps(fs, makeConverter().convert));
    const sceneBefore = fs.files.get(`${ROOT}/diagrams/00-bridge.scene.json`);
    const manifestBefore = fs.files.get(`${ROOT}/.design/diagrams.json`);

    const { convert: convert2, calls: calls2 } = makeConverter();
    const result = await migrateDossier(makeDeps(fs, convert2));

    expect(calls2).toHaveLength(0);
    expect(result.migrated).toEqual([]);
    expect(result.skipped.sort()).toEqual([
      "diagrams/00-bridge.scene.json",
      "diagrams/er.scene.json",
      "diagrams/high-level-arch.scene.json",
    ]);
    expect(fs.files.get(`${ROOT}/diagrams/00-bridge.scene.json`)).toBe(sceneBefore);
    expect(fs.files.get(`${ROOT}/.design/diagrams.json`)).toBe(manifestBefore);
  });
});

// ---------------------------------------------------------------------------
// C1：manifest 鍵路徑逃逸（任意寫檔，O-1 紅線）
// ---------------------------------------------------------------------------

describe("migrateDossier — 路徑逃逸防線（審查 C1）", () => {
  it("manifest 含 ../../ 逃逸的 .mmd 鍵 → 中止、零寫入、不讀卷宗外路徑", async () => {
    const fs = new FakeMigrationFs();
    // 用 .mmd 逃逸鍵：沒防線時 migrateDossier 會 stat／read／write 到卷宗外（真正的 C1 破口）。
    const evil = { "../../../etc/passwd.mmd": { catalogId: "er", name: "x", approxNote: null } };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(evil));
    const { convert, calls } = makeConverter();

    await expect(migrateDossier(makeDeps(fs, convert))).rejects.toBeInstanceOf(MigrationError);

    expect(calls).toHaveLength(0); // 沒轉任何圖
    expect(fs.writeCalls).toHaveLength(0); // 零寫入
    // 只讀了卷宗內的 manifest；沒有任何帶 .. 的卷宗外讀取（spy 斷言）
    expect(fs.readCalls.some((p) => p.includes(".."))).toBe(false);
    expect(fs.readCalls).toEqual([`${ROOT}/.design/diagrams.json`]);
  });

  it("writeAtomic 第二道防線：相對路徑含 .. 或絕對 → 丟 MigrationError、零寫入", async () => {
    const fs = new FakeMigrationFs();
    await expect(writeAtomic({ root: ROOT, fs }, [{ rel: "../evil.json", data: "x" }])).rejects.toBeInstanceOf(
      MigrationError,
    );
    await expect(writeAtomic({ root: ROOT, fs }, [{ rel: "/etc/passwd", data: "x" }])).rejects.toBeInstanceOf(
      MigrationError,
    );
    expect(fs.writeCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// H1：錯誤契約——讀檔與轉換失敗統一收斂成 MigrationError
// ---------------------------------------------------------------------------

describe("migrateDossier — 錯誤契約（審查 H1）", () => {
  it(".mmd 缺檔 → 丟 MigrationError（不是原生 fs 錯）", async () => {
    const fs = new FakeMigrationFs();
    const manifest = { "diagrams/er.mmd": { catalogId: "er", name: "ER 圖", approxNote: null } };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(manifest, null, 2) + "\n");
    // 不 seed er.mmd → readTextFile 讀不到
    await expect(migrateDossier(makeDeps(fs, makeConverter().convert))).rejects.toBeInstanceOf(MigrationError);
  });

  it("diagrams.json 本身缺檔 → 丟 MigrationError", async () => {
    const fs = new FakeMigrationFs();
    await expect(migrateDossier(makeDeps(fs, makeConverter().convert))).rejects.toBeInstanceOf(MigrationError);
  });

  it("convert 丟錯 → 丟 MigrationError、零檔案寫入", async () => {
    const fs = new FakeMigrationFs();
    seedExpenseApp(fs);
    const convert: MermaidConverter = async () => {
      throw new Error("mermaid parse boom");
    };
    await expect(migrateDossier(makeDeps(fs, convert))).rejects.toBeInstanceOf(MigrationError);
    expect(fs.writeCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// L：catalog 損毀與非「找不到」的 I/O 錯不靜默
// ---------------------------------------------------------------------------

describe("migrateDossier — catalog 損毀與 I/O 錯不靜默（審查 L）", () => {
  it("catalogId 在圖目錄查無此 id → 丟 MigrationError（不靜默當 deferred）", async () => {
    const fs = new FakeMigrationFs();
    const manifest = { "diagrams/ghost.mmd": { catalogId: "no-such-id", name: "x", approxNote: null } };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(manifest, null, 2) + "\n");
    fs.seed(`${ROOT}/diagrams/ghost.mmd`, "flowchart LR\n");
    await expect(migrateDossier(makeDeps(fs, makeConverter().convert))).rejects.toBeInstanceOf(MigrationError);
  });

  it("fileExists 遇非「找不到」的 I/O 錯（權限）→ 丟 MigrationError（不當成不存在）", async () => {
    const fs = new FakeMigrationFs({ statErrorContaining: "er.scene.json" });
    const manifest = { "diagrams/er.mmd": { catalogId: "er", name: "ER 圖", approxNote: null } };
    fs.seed(`${ROOT}/.design/diagrams.json`, JSON.stringify(manifest, null, 2) + "\n");
    fs.seed(`${ROOT}/diagrams/er.mmd`, MMD.er);
    await expect(migrateDossier(makeDeps(fs, makeConverter().convert))).rejects.toBeInstanceOf(MigrationError);
  });
});
