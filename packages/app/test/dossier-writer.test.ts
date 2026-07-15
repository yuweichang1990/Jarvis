// DossierWriter 落盤轉接層單元測試（T-18，app 半）。Capacitor Filesystem 與 SceneBridge
// 都以假件注入，不碰真磁碟、不碰真畫布。重點：兩階段 fail-closed（先寫暫存再改名、
// 任一步失敗刪暫存不留半成品）、驗證未過整批不寫、場景檔規範化序列化（同景重存 diff 為零）。
import { describe, expect, it } from "vitest";
import { canonicalizeScene } from "jarvis-core/src/dossier";
import type { CatalogEntry, DiagramEntry } from "jarvis-core/src/dossier";
import { createDossierWriter, DossierWriteError } from "../src/dossier-writer";
import type { DiagramArtifacts, FilesystemLike, SceneArtifactSource } from "../src/dossier-writer";

const ROOT = "dossiers/test";

const MINI_CATALOG: CatalogEntry[] = [
  { id: "bridge", name: "開場橋接圖", fidelity: "approximate", approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似" },
  { id: "er", name: "ER 圖", fidelity: "native" },
];

const BRIDGE: DiagramEntry = {
  catalogId: "bridge",
  name: "開場橋接圖",
  sceneFile: "diagrams/00-bridge.scene.json",
  exports: { svg: "diagrams/00-bridge.svg" },
  approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似",
};

// 揮發欄位（updated/versionNonce）不同的兩份「同一場景」，用來驗規範化序列化。
function sceneWithVolatile(nonce: number, updated: number) {
  return {
    type: "excalidraw",
    version: 2,
    elements: [{ id: "a", type: "rectangle", text: "拍發票", versionNonce: nonce, updated, isDeleted: false }],
    appState: { viewBackgroundColor: "#fff" },
  };
}

interface FailConfig {
  failWriteOnCall?: number; // 第 N 次 writeFile 拋錯
  failRenameOnCall?: number; // 第 N 次 rename 拋錯
}

class FakeFs implements FilesystemLike {
  staging = new Map<string, string>();
  files = new Map<string, string>();
  writeCalls: string[] = [];
  renameCalls: Array<{ from: string; to: string }> = [];
  deleteCalls: string[] = [];
  constructor(private fail: FailConfig = {}) {}
  async writeFile(o: { path: string; data: string | Blob }) {
    this.writeCalls.push(o.path);
    if (this.fail.failWriteOnCall === this.writeCalls.length) throw new Error("disk full");
    this.staging.set(o.path, String(o.data));
    return { uri: `file://${o.path}` };
  }
  async rename(o: { from: string; to: string }) {
    this.renameCalls.push({ from: o.from, to: o.to });
    if (this.fail.failRenameOnCall === this.renameCalls.length) throw new Error("rename failed");
    const data = this.staging.get(o.from);
    if (data === undefined) throw new Error(`rename source missing: ${o.from}`);
    this.staging.delete(o.from);
    this.files.set(o.to, data);
  }
  async mkdir() {}
  async deleteFile(o: { path: string }) {
    this.deleteCalls.push(o.path);
    this.staging.delete(o.path);
    this.files.delete(o.path);
  }
}

class FakeSceneSource implements SceneArtifactSource {
  calls: DiagramEntry[] = [];
  constructor(private artifacts: DiagramArtifacts) {}
  async artifactsFor(entry: DiagramEntry): Promise<DiagramArtifacts> {
    this.calls.push(entry);
    return this.artifacts;
  }
}

function makeWriter(fs: FakeFs, scene: FakeSceneSource, now = () => "2026-07-10") {
  return createDossierWriter({ root: ROOT, fs, sceneSource: scene, catalog: MINI_CATALOG, now });
}

// ---------------------------------------------------------------------------
// Happy path + 兩階段
// ---------------------------------------------------------------------------

describe("commitPlan - happy path 與兩階段落盤", () => {
  it("寫出 intent.md、圖場景檔、SVG、diagrams.json、README.md，回傳相對路徑", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: sceneWithVolatile(5, 9), svg: "<svg>bridge</svg>" });
    const writer = makeWriter(fs, scene);

    const { written } = await writer.commitPlan({
      intentMd: "## 意圖概述\n\n鄰里工具共享。",
      cards: [{ type: "intent", title: "工具共享" }],
      diagrams: [BRIDGE],
    });

    expect(written).toContain("intent.md");
    expect(written).toContain("diagrams/00-bridge.scene.json");
    expect(written).toContain("diagrams/00-bridge.svg");
    expect(written).toContain(".design/diagrams.json");
    expect(written).toContain("README.md");
    expect(fs.files.get(`${ROOT}/diagrams/00-bridge.svg`)).toBe("<svg>bridge</svg>");
    expect(fs.files.get(`${ROOT}/intent.md`)).toContain("## 意圖卡");
  });

  it("每個 writeFile 先寫 .jarvis-tmp，再逐一 rename 就位（先寫暫存再改名）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: sceneWithVolatile(5, 9), svg: "<svg/>" });
    await makeWriter(fs, scene).commitPlan({ cards: [{ type: "intent", title: "x" }], diagrams: [BRIDGE] });

    expect(fs.writeCalls.every((p) => p.endsWith(".jarvis-tmp"))).toBe(true);
    expect(fs.renameCalls.every((r) => r.from.endsWith(".jarvis-tmp") && !r.to.endsWith(".jarvis-tmp"))).toBe(true);
    // 最終檔案沒有任何 .jarvis-tmp 殘留
    expect([...fs.files.keys()].some((p) => p.endsWith(".jarvis-tmp"))).toBe(false);
    expect(fs.staging.size).toBe(0);
    expect(fs.writeCalls.length).toBe(fs.renameCalls.length);
  });

  it("向 SceneBridge 要匯出物（artifactsFor 帶著該 DiagramEntry 被呼叫）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: sceneWithVolatile(5, 9), svg: "<svg/>" });
    await makeWriter(fs, scene).commitPlan({ diagrams: [BRIDGE] });
    expect(scene.calls).toHaveLength(1);
    expect(scene.calls[0].catalogId).toBe("bridge");
  });

  it("glossary 存在時寫出 glossary.md（FR-42）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    const { written } = await makeWriter(fs, scene).commitPlan({
      intentMd: "## 意圖",
      glossary: [{ term: "一本帳", meaning: "全家共用的同一份帳本", speculative: true }],
    });
    expect(written).toContain("glossary.md");
    expect(fs.files.get(`${ROOT}/glossary.md`)).toContain("一本帳");
  });
});

// ---------------------------------------------------------------------------
// 規範化序列化（FR-24：同景重存 diff 為零）
// ---------------------------------------------------------------------------

describe("commitPlan - 場景檔規範化序列化", () => {
  it("落盤的場景檔＝canonicalizeScene（剝 updated、versionNonce 歸一）", async () => {
    const fs = new FakeFs();
    const raw = sceneWithVolatile(12345, 999);
    const scene = new FakeSceneSource({ scene: raw, svg: "<svg/>" });
    await makeWriter(fs, scene).commitPlan({ diagrams: [BRIDGE] });
    const written = fs.files.get(`${ROOT}/diagrams/00-bridge.scene.json`);
    expect(written).toBe(canonicalizeScene(raw));
    expect(written).not.toContain("updated");
  });

  it("同一場景（揮發欄位不同）重存兩次，場景檔位元完全相同（diff 為零）", async () => {
    const fsA = new FakeFs();
    await makeWriter(fsA, new FakeSceneSource({ scene: sceneWithVolatile(1, 100), svg: "<svg/>" })).commitPlan({
      diagrams: [BRIDGE],
    });
    const fsB = new FakeFs();
    await makeWriter(fsB, new FakeSceneSource({ scene: sceneWithVolatile(999, 888), svg: "<svg/>" })).commitPlan({
      diagrams: [BRIDGE],
    });
    expect(fsB.files.get(`${ROOT}/diagrams/00-bridge.scene.json`)).toBe(
      fsA.files.get(`${ROOT}/diagrams/00-bridge.scene.json`),
    );
  });
});

// ---------------------------------------------------------------------------
// D6：diagrams.json 的 mermaidDraft 欄位顯式化
// ---------------------------------------------------------------------------

describe("commitPlan - diagrams.json 的 mermaidDraft（D6）", () => {
  const manifestOf = (fs: FakeFs) => JSON.parse(fs.files.get(`${ROOT}/.design/diagrams.json`)!);

  it("條目帶正典 .mmd 草稿路徑 → diagrams.json 顯式寫入 mermaidDraft", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "<svg/>" });
    await makeWriter(fs, scene).commitPlan({
      diagrams: [{ ...BRIDGE, mermaidDraft: "diagrams/00-bridge.mmd" }],
    });
    expect(manifestOf(fs)["diagrams/00-bridge.scene.json"].mermaidDraft).toBe("diagrams/00-bridge.mmd");
  });

  it("條目無 mermaidDraft → manifest 形狀與舊版相同（不強塞 null，向後相容）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "<svg/>" });
    await makeWriter(fs, scene).commitPlan({ diagrams: [BRIDGE] });
    expect(manifestOf(fs)["diagrams/00-bridge.scene.json"]).toEqual({
      catalogId: "bridge",
      name: "開場橋接圖",
      approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似",
    });
  });

  it("引擎現況：mermaidDraft 裝的是 Mermaid 原文（非路徑）→ 不落入 manifest 的路徑欄位", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "<svg/>" });
    await makeWriter(fs, scene).commitPlan({
      diagrams: [{ ...BRIDGE, mermaidDraft: "flowchart TD\n  A-->B" }],
    });
    const entry = manifestOf(fs)["diagrams/00-bridge.scene.json"];
    expect(entry.mermaidDraft).toBeUndefined();
    expect(JSON.stringify(entry)).not.toContain("A-->B"); // 原文內容絕不進 manifest
  });

  it("紅例：mermaidDraft 夾帶 ../ 逃逸 → 整批拒寫、零檔案落地（與 sceneFile 同級防線）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    await expect(
      makeWriter(fs, scene).commitPlan({
        diagrams: [{ ...BRIDGE, mermaidDraft: "../../etc/passwd.mmd" }],
      }),
    ).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.writeCalls).toHaveLength(0);
    expect(fs.files.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// fail-closed：驗證未過 → 一個檔案都不寫
// ---------------------------------------------------------------------------

describe("commitPlan - 驗證未過整批不寫（fail-closed）", () => {
  it("近似圖缺 approxNote（catalog 也沒有）→ 丟 DossierWriteError，完全沒呼叫 writeFile", async () => {
    const noNoteCatalog: CatalogEntry[] = [{ id: "bridge", name: "開場橋接圖", fidelity: "approximate" }];
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    const writer = createDossierWriter({ root: ROOT, fs, sceneSource: scene, catalog: noNoteCatalog, now: () => "2026-07-10" });

    await expect(
      writer.commitPlan({ diagrams: [{ ...BRIDGE, approxNote: undefined }] }),
    ).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.writeCalls).toHaveLength(0);
    expect(fs.files.size).toBe(0);
  });

  it("路徑逃逸（sceneFile ../evil）→ 丟 DossierWriteError，不寫任何檔", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    await expect(
      makeWriter(fs, scene).commitPlan({ diagrams: [{ ...BRIDGE, sceneFile: "../evil.scene.json" }] }),
    ).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.writeCalls).toHaveLength(0);
  });

  it("缺 sceneFile → 整批拒寫、零檔案落地（對照 test_missing_mermaid，審查 HIGH）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    await expect(
      makeWriter(fs, scene).commitPlan({
        intentMd: "## 意圖說明",
        diagrams: [{ ...BRIDGE, sceneFile: undefined as unknown as string }],
      }),
    ).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.writeCalls).toHaveLength(0);
    expect(fs.files.size).toBe(0);
  });

  it("exports.svg 空字串 → 整批拒寫、零檔案落地", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    await expect(
      makeWriter(fs, scene).commitPlan({ diagrams: [{ ...BRIDGE, exports: { svg: "" } }] }),
    ).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.writeCalls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// M1：intent.md 存在判準一致——只給空白 intentMd 不寫 intent.md，README 也標「尚未建立」
// ---------------------------------------------------------------------------

describe("commitPlan - intent.md 存在判準一致（審查 M1）", () => {
  it("只給空白 intentMd（無卡片/矛盾/限制）→ 不寫 intent.md，README 標「尚未建立」", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    const { written } = await makeWriter(fs, scene).commitPlan({ intentMd: "   " });
    expect(written).not.toContain("intent.md");
    expect(fs.files.has(`${ROOT}/intent.md`)).toBe(false);
    expect(fs.files.get(`${ROOT}/README.md`)).toContain("- intent.md：（尚未建立）");
  });
});

// ---------------------------------------------------------------------------
// fail-closed：寫入中途失敗 → 回滾暫存、不留半成品
// ---------------------------------------------------------------------------

describe("commitPlan - 寫入失敗回滾（不留半成品）", () => {
  it("第 2 次 writeFile 失敗 → 丟錯、刪掉已寫的暫存檔、沒有任何 rename、最終無檔案", async () => {
    const fs = new FakeFs({ failWriteOnCall: 2 });
    const scene = new FakeSceneSource({ scene: sceneWithVolatile(5, 9), svg: "<svg/>" });
    await expect(
      makeWriter(fs, scene).commitPlan({ cards: [{ type: "intent", title: "x" }], diagrams: [BRIDGE] }),
    ).rejects.toBeInstanceOf(DossierWriteError);

    expect(fs.renameCalls).toHaveLength(0); // 尚未進入改名階段
    expect(fs.deleteCalls).toHaveLength(1); // 第 1 個暫存檔被回滾刪除
    expect(fs.deleteCalls[0].endsWith(".jarvis-tmp")).toBe(true);
    expect(fs.files.size).toBe(0); // 卷宗零可見檔案
  });

  it("rename 階段中途失敗 → 歸零：已改名的最終檔一併刪除，卷宗零檔案（審查 CRITICAL）", async () => {
    const fs = new FakeFs({ failRenameOnCall: 2 });
    const scene = new FakeSceneSource({ scene: sceneWithVolatile(5, 9), svg: "<svg/>" });
    await expect(
      makeWriter(fs, scene).commitPlan({ cards: [{ type: "intent", title: "x" }], diagrams: [BRIDGE] }),
    ).rejects.toBeInstanceOf(DossierWriteError);
    // 第 1 個已改名就位的最終檔也被回滾刪除——整個操作真正歸零（比照 write 階段失敗的斷言強度）
    expect(fs.files.size).toBe(0);
    expect([...fs.files.keys()].some((p) => p.endsWith(".jarvis-tmp"))).toBe(false);
    expect(fs.staging.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// saveSession
// ---------------------------------------------------------------------------

describe("saveSession - 兩階段寫 .design/session.json", () => {
  const VALID_PROJECTION = {
    phase: "intent_open",
    intentCategory: "unclear",
    axisMaturity: { problemAndAudience: 0.2, userFlow: 0.1, businessValue: 0.1 },
  };

  it("寫出 session.json（先暫存再改名），含投影內容", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    const { written } = await makeWriter(fs, scene).saveSession(VALID_PROJECTION);
    expect(written).toEqual([".design/session.json"]);
    const body = fs.files.get(`${ROOT}/.design/session.json`)!;
    expect(JSON.parse(body).phase).toBe("intent_open");
    expect(fs.writeCalls[0].endsWith(".jarvis-tmp")).toBe(true);
  });

  it("帶場景快照時 session.json 併入 lastSceneDigest", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    const digest = { nodes: [], edges: [], groups: [], meta: { elementCount: 0, truncated: false } };
    await makeWriter(fs, scene).saveSession(VALID_PROJECTION, digest);
    const body = JSON.parse(fs.files.get(`${ROOT}/.design/session.json`)!);
    expect(body.lastSceneDigest).toEqual(digest);
  });

  it("投影未過 session schema → 丟 DossierWriteError，不寫（fail-closed，審查 M2）", async () => {
    const fs = new FakeFs();
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    // 缺 axisMaturity 與 intentCategory（session schema 必填）
    await expect(makeWriter(fs, scene).saveSession({ phase: "intent_open" })).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.writeCalls).toHaveLength(0);
    expect(fs.files.size).toBe(0);
  });

  it("寫入失敗（合法投影）→ 丟 DossierWriteError 並回滾暫存", async () => {
    const fs = new FakeFs({ failWriteOnCall: 1 });
    const scene = new FakeSceneSource({ scene: {}, svg: "" });
    await expect(makeWriter(fs, scene).saveSession(VALID_PROJECTION)).rejects.toBeInstanceOf(DossierWriteError);
    expect(fs.files.size).toBe(0);
  });
});
