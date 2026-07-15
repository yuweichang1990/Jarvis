// FileCabinet 純函式測試（T-23）：卷宗檢視組裝、孤兒圖判定（e2e 第 27 條）、
// 場景檔結構驗證（e2e 第 25 條、FR-26）、markdown 安全子集解析。全決定性、零 IO。
import { describe, expect, it } from "vitest";
import {
  buildDossierView,
  displayDiagramName,
  parseManifest,
  parseMarkdownBlocks,
  safeSceneFile,
  validateSceneRaw,
} from "../../src/ui/FileCabinetModel";

describe("buildDossierView 卷宗檔案清單", () => {
  it("markdown 依正典順序列出、只列存在的檔", () => {
    const view = buildDossierView({
      name: "記帳 App",
      rootFiles: ["README.md", "intent.md"], // 亂序、缺 architecture/glossary
      diagramFiles: [],
      manifest: {},
    });
    expect(view.markdownFiles.map((m) => m.kind)).toEqual(["intent", "readme"]);
    expect(view.markdownFiles[0].label).toBe("意圖 intent");
  });

  it("圖：manifest 登記且場景檔在 → 非孤兒，帶名稱、approxNote 與 SVG 路徑", () => {
    const view = buildDossierView({
      name: "記帳 App",
      rootFiles: ["intent.md"],
      diagramFiles: ["00-bridge.scene.json", "00-bridge.svg"],
      manifest: {
        "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: "以 flowchart 近似" },
      },
    });
    expect(view.diagrams).toHaveLength(1);
    const d = view.diagrams[0];
    expect(d.orphan).toBeNull();
    expect(d.name).toBe("開場橋接圖");
    expect(d.approxNote).toBe("以 flowchart 近似");
    expect(d.svgPath).toBe("diagrams/00-bridge.svg");
    expect(displayDiagramName(d)).toBe("開場橋接圖（近似）");
  });

  it("孤兒（e2e 27）：manifest 有登記但場景檔不在 → missing-file", () => {
    const view = buildDossierView({
      name: "記帳 App",
      rootFiles: [],
      diagramFiles: [], // 場景檔不在
      manifest: { "diagrams/ghost.scene.json": { name: "幽靈圖" } },
    });
    expect(view.diagrams[0].orphan).toBe("missing-file");
    expect(view.diagrams[0].svgPath).toBeNull();
  });

  it("孤兒（e2e 27）：場景檔在但 manifest 沒登記 → unlisted", () => {
    const view = buildDossierView({
      name: "記帳 App",
      rootFiles: [],
      diagramFiles: ["stray.scene.json", "stray.svg"],
      manifest: {},
    });
    expect(view.diagrams[0].orphan).toBe("unlisted");
    expect(view.diagrams[0].name).toBe("stray");
    expect(view.diagrams[0].svgPath).toBe("diagrams/stray.svg");
  });

  it("圖清單依 sceneFile 決定性排序", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: ["b.scene.json", "a.scene.json"],
      manifest: {},
    });
    expect(view.diagrams.map((d) => d.sceneFile)).toEqual([
      "diagrams/a.scene.json",
      "diagrams/b.scene.json",
    ]);
  });

  it("近似圖顯示名加「(近似)」，一般圖不加", () => {
    const plain = { sceneFile: "d/x.scene.json", name: "能力圖", approxNote: null, svgPath: null, mermaidDraftPath: null, orphan: null } as const;
    expect(displayDiagramName(plain)).toBe("能力圖");
  });

  it("H1 路徑逃逸：manifest 鍵夾帶 ../ → 標為 invalid、sceneFile 中性化為空、不採信 name", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: ["00-bridge.scene.json"], // 卷宗內真實檔存在
      manifest: { "../../evil/00-bridge.scene.json": { name: "開場橋接圖" } },
    });
    const invalid = view.diagrams.find((d) => d.orphan === "invalid");
    expect(invalid).toBeTruthy();
    expect(invalid!.sceneFile).toBe(""); // 絕不把原始鍵放進 sceneFile
    expect(invalid!.name).not.toBe("開場橋接圖"); // 不採信 entry.name（不冒充正常圖）
    // 真實檔以「未登記」孤兒身分出現，不被 ../ 鍵冒名頂替
    const real = view.diagrams.find((d) => d.sceneFile === "diagrams/00-bridge.scene.json");
    expect(real?.orphan).toBe("unlisted");
  });

  it("mermaidDraft（D6）：manifest 顯式欄位優先——欄位合法且檔案在 → 帶草稿路徑", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: ["00-bridge.scene.json", "legacy-bridge.mmd"],
      manifest: {
        "diagrams/00-bridge.scene.json": { name: "開場橋接圖", mermaidDraft: "diagrams/legacy-bridge.mmd" },
      },
    });
    // 顯式欄位可指向不同 basename 的草稿檔（隱含慣例做不到的情況）
    expect(view.diagrams[0].mermaidDraftPath).toBe("diagrams/legacy-bridge.mmd");
  });

  it("mermaidDraft（D6）：無欄位時回退舊慣例——同 basename 的 .mmd 在磁碟 → 帶路徑；不在 → null", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: ["a.scene.json", "a.mmd", "b.scene.json"],
      manifest: {
        "diagrams/a.scene.json": { name: "有草稿" },
        "diagrams/b.scene.json": { name: "沒草稿" },
      },
    });
    expect(view.diagrams.find((d) => d.sceneFile === "diagrams/a.scene.json")!.mermaidDraftPath).toBe(
      "diagrams/a.mmd",
    );
    expect(view.diagrams.find((d) => d.sceneFile === "diagrams/b.scene.json")!.mermaidDraftPath).toBeNull();
  });

  it("mermaidDraft（D6）紅例：欄位夾帶 ../ 逃逸 → fail-closed 回 null，原始值不進任何路徑欄位", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: ["00-bridge.scene.json", "00-bridge.mmd"],
      manifest: {
        "diagrams/00-bridge.scene.json": { name: "圖", mermaidDraft: "../../etc/passwd.mmd" },
      },
    });
    const d = view.diagrams[0];
    expect(d.mermaidDraftPath).toBeNull(); // 不採信、也不回退慣例（欄位在但壞掉＝資料可疑）
    expect(JSON.stringify(view)).not.toContain("passwd"); // 原始值絕不外流
  });

  it("mermaidDraft（D6）：欄位合法但草稿檔不在磁碟 → null（誠實缺席，不憑空造路徑）", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: ["a.scene.json"],
      manifest: { "diagrams/a.scene.json": { name: "圖", mermaidDraft: "diagrams/gone.mmd" } },
    });
    expect(view.diagrams[0].mermaidDraftPath).toBeNull();
  });

  it("H1：正典鍵通過、缺前綴與多層路徑一律 invalid", () => {
    const view = buildDossierView({
      name: "d",
      rootFiles: [],
      diagramFiles: [],
      manifest: {
        "diagrams/ok.scene.json": { name: "正典" },
        "ok.scene.json": { name: "缺前綴" },
        "sub/diagrams/x.scene.json": { name: "多層" },
      },
    });
    expect(view.diagrams.find((d) => d.sceneFile === "diagrams/ok.scene.json")?.orphan).toBe("missing-file");
    expect(view.diagrams.filter((d) => d.orphan === "invalid")).toHaveLength(2);
  });
});

describe("safeSceneFile 路徑安全（H1）", () => {
  it("正典鍵回傳自身", () => {
    expect(safeSceneFile("diagrams/00-bridge.scene.json")).toBe("diagrams/00-bridge.scene.json");
  });
  it("逃逸與非正典一律回 null", () => {
    expect(safeSceneFile("../secret.scene.json")).toBeNull();
    expect(safeSceneFile("diagrams/../../secret.scene.json")).toBeNull();
    expect(safeSceneFile("00-bridge.scene.json")).toBeNull(); // 缺前綴
    expect(safeSceneFile("diagrams/sub/x.scene.json")).toBeNull(); // 多層
    expect(safeSceneFile("diagrams/x.png")).toBeNull(); // 非場景檔
    expect(safeSceneFile("diagrams/.scene.json")).toBeNull(); // base 空
  });
});

describe("parseManifest 安全解析", () => {
  it("正常 JSON 物件原樣解析", () => {
    expect(parseManifest('{"diagrams/a.scene.json":{"name":"甲"}}')).toEqual({
      "diagrams/a.scene.json": { name: "甲" },
    });
  });
  it("壞 JSON fail-closed 回空物件（不炸）", () => {
    expect(parseManifest("{ not json")).toEqual({});
    expect(parseManifest("[1,2,3]")).toEqual({}); // 陣列不是 manifest
  });
});

describe("validateSceneRaw 結構驗證（fail-closed）", () => {
  it("合法場景（頂層物件帶 elements 陣列）通過並回傳解析結果", () => {
    const result = validateSceneRaw('{"type":"excalidraw","elements":[{"id":"a"}]}');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.scene.elements).toHaveLength(1);
  });
  it("壞 JSON 被擋下", () => {
    const result = validateSceneRaw("{ broken");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("JSON");
  });
  it("缺 elements 陣列被擋下", () => {
    expect(validateSceneRaw('{"type":"excalidraw"}').ok).toBe(false);
    expect(validateSceneRaw('{"elements":"nope"}').ok).toBe(false);
  });
  it("頂層是陣列被擋下", () => {
    expect(validateSceneRaw("[]").ok).toBe(false);
  });
  it("M1：elements 內含非物件（[null]、[42]、含字串）被擋下", () => {
    expect(validateSceneRaw('{"elements":[null]}').ok).toBe(false);
    expect(validateSceneRaw('{"elements":[42]}').ok).toBe(false);
    expect(validateSceneRaw('{"elements":[{"id":"a"},"x"]}').ok).toBe(false);
    expect(validateSceneRaw('{"elements":[{"id":"a"}]}').ok).toBe(true); // 全是物件才通過
  });
});

describe("parseMarkdownBlocks 安全子集", () => {
  it("標題、清單、段落各自成塊", () => {
    const blocks = parseMarkdownBlocks("# 標題\n\n段落一\n段落續行\n\n- 甲\n- 乙");
    expect(blocks).toEqual([
      { type: "heading", level: 1, text: "標題" },
      { type: "paragraph", text: "段落一\n段落續行" },
      { type: "list", items: ["甲", "乙"] },
    ]);
  });

  it("## 與 ### 認得層級", () => {
    const blocks = parseMarkdownBlocks("## 二級\n### 三級");
    expect(blocks).toEqual([
      { type: "heading", level: 2, text: "二級" },
      { type: "heading", level: 3, text: "三級" },
    ]);
  });

  it("行內看似 HTML 的內容不被解析成標籤，原樣留在文字裡（呈現層再轉義）", () => {
    const blocks = parseMarkdownBlocks("正常字 <img src=x onerror=alert(1)> 後面");
    expect(blocks).toEqual([{ type: "paragraph", text: "正常字 <img src=x onerror=alert(1)> 後面" }]);
  });

  it("* 也是清單標記", () => {
    expect(parseMarkdownBlocks("* 一\n* 二")).toEqual([{ type: "list", items: ["一", "二"] }]);
  });
});
