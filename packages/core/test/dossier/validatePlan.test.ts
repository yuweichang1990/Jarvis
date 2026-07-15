// validatePlan Vitest 案例——平移自 dossier.py 三個 pytest 檔（test_dossier.py、
// test_cards.py、test_arch_writer.py）中「先驗證、驗不過整筆拒絕」的行為測資。
// 對照表（平移／豁免／改寫）見交付報告。這裡收攏所有「驗證紅例」：路徑逃逸（O-1）、
// catalogId 不存在、近似圖缺 approxNote、缺標題（FR-40）、敘事段清空、session schema、
// 卡片、矛盾、決策（FR-36 三段）、質詰的驗證。
//
// 直譯註記：dossier.py 的 write_dossier 是「驗證＋落盤」一體；TS 版把驗證抽成純函式
// validatePlan（回錯誤清單、不丟例外、不碰磁碟），落盤在 app 的 commitPlan。原版
// pytest.raises((DossierWriteError, SchemaValidationError)) 對應本檔「errors 非空」。
import { describe, expect, it } from "vitest";
import { validatePlan } from "../../src/dossier";
import type { CatalogEntry, DossierWritePlan } from "../../src/dossier";

// catalog-mini.json 的等價鏡像（bridge 近似需 approxNote、er 原生不需）。
const MINI_CATALOG: CatalogEntry[] = [
  {
    id: "bridge",
    name: "開場橋接圖",
    fidelity: "approximate",
    approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似",
  },
  { id: "er", name: "ER 圖", fidelity: "native" },
];

const ROOT = "/dossier";

function bridgeEntry(overrides: Record<string, unknown> = {}) {
  return {
    catalogId: "bridge",
    name: "開場橋接圖",
    sceneFile: "diagrams/00-bridge.scene.json",
    exports: { svg: "diagrams/00-bridge.svg" },
    approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Happy path：完整合法計畫 → 空錯誤清單
// ---------------------------------------------------------------------------

describe("validatePlan - happy path", () => {
  it("完整合法計畫（含近似圖與有效 session）回傳空錯誤清單", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n鄰里工具共享。",
      diagrams: [bridgeEntry()],
      session: {
        phase: "intent_open",
        axisMaturity: { problemAndAudience: 0.2, userFlow: 0.1, businessValue: 0.1 },
        intentCategory: "unclear",
        diagrams: [{ catalogId: "bridge", file: "diagrams/00-bridge.scene.json" }],
      },
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 近似圖無任何 approxNote → 錯誤（pytest: TestMissingApproxNote）
// ---------------------------------------------------------------------------

describe("validatePlan - 近似圖 approxNote（ADR-12/FR-11）", () => {
  it("近似圖（bridge）未提供 approxNote 且 catalog 也沒有 → 錯誤含 approxNote", () => {
    const noNoteCatalog: CatalogEntry[] = [
      { id: "bridge", name: "開場橋接圖", fidelity: "approximate" },
    ];
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ approxNote: undefined })],
    };
    const errors = validatePlan(plan, noNoteCatalog);
    expect(errors.some((e) => e.includes("approxNote"))).toBe(true);
  });

  it("近似圖自帶 approxNote → 該條不報錯", () => {
    const noNoteCatalog: CatalogEntry[] = [
      { id: "bridge", name: "開場橋接圖", fidelity: "approximate" },
    ];
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ approxNote: "自帶近似說明" })],
    };
    expect(validatePlan(plan, noNoteCatalog)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// session 非法列舉 → 錯誤（pytest: TestInvalidSession）
// ---------------------------------------------------------------------------

describe("validatePlan - session schema（fail-closed）", () => {
  it("session.phase 非法值 → 錯誤（整筆拒絕）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      intentMd: "## 意圖測試段落",
      session: {
        phase: "not_a_valid_phase",
        axisMaturity: { problemAndAudience: 0.3, userFlow: 0.3, businessValue: 0.3 },
        intentCategory: "unclear",
      },
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("session.intentCategory 非法值 → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      session: {
        phase: "intent_open",
        axisMaturity: { problemAndAudience: 0.2, userFlow: 0.2, businessValue: 0.2 },
        intentCategory: "THIS_DOES_NOT_EXIST",
      },
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 路徑逃逸（O-1）（pytest: TestPathTraversal）——改寫：file → sceneFile
// ---------------------------------------------------------------------------

describe("validatePlan - 路徑逃逸防護（O-1）", () => {
  it("sceneFile 相對逃逸（../evil）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "../evil.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  it("sceneFile 絕對路徑（Windows 磁碟機）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "C:\\Users\\evil\\x.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  it("sceneFile 絕對路徑（posix）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "/etc/evil.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  it("sceneFile 深層逃逸（sub/../../evil）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "sub/../../evil.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  it("exports.svg 逃逸也被擋（路徑檢查涵蓋所有圖檔欄位）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ exports: { svg: "../evil.svg" } })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  // T-25 審查 M2 追補三種形狀：UNC、混合斜線逃逸、純磁碟代號（無斜線）。
  it("sceneFile UNC 路徑（\\\\server\\share）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "\\\\server\\share\\evil.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  it("sceneFile 混合反斜線逃逸（..\\../evil）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "..\\../evil.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  it("sceneFile 純磁碟代號無斜線（C:evil.json）→ 錯誤含 O-1", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "C:evil.scene.json" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });

  // D6 釘住：mermaidDraft 與 sceneFile 走同一道路徑檢查（pathFields 已涵蓋，這裡防回歸）。
  it("mermaidDraft 逃逸（../evil.mmd）與絕對路徑 → 錯誤含 O-1", () => {
    const escape: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ mermaidDraft: "../evil.mmd" })],
    };
    expect(validatePlan(escape, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
    const absolute: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ mermaidDraft: "/etc/evil.mmd" })],
    };
    expect(validatePlan(absolute, MINI_CATALOG).some((e) => e.includes("O-1"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 缺標題（FR-40）（改寫自 pytest: test_missing_mermaid_rejects——mermaid 欄位已退役，
// 新模型每張圖必帶標題 name）
// ---------------------------------------------------------------------------

describe("validatePlan - 每張圖必帶標題（FR-40）", () => {
  it("diagram 缺 name（標題）→ 錯誤含 FR-40", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ name: "" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("FR-40"))).toBe(true);
  });

  it("diagram 缺 sceneFile（改寫自 empty file 紅例）→ 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: "" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("sceneFile"))).toBe(true);
  });

  it("diagram sceneFile 為 undefined → 錯誤（必填繞過防呆，審查 HIGH）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ sceneFile: undefined })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("sceneFile"))).toBe(true);
  });

  it("diagram exports 無 svg → 錯誤（svg 是舊 file/mermaid 對應物，必填非空）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ exports: {} })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("exports.svg"))).toBe(true);
  });

  it("diagram exports.svg 為空字串 → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ exports: { svg: "" } })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("exports.svg"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// catalogId 不存在 → 錯誤
// ---------------------------------------------------------------------------

describe("validatePlan - catalogId 存在性", () => {
  it("catalogId 不在圖目錄 → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry({ catalogId: "no_such_id", approxNote: "x" })],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("圖目錄"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 卡片驗證（pytest: TestValueCardMissingStatus）
// ---------------------------------------------------------------------------

describe("validatePlan - 卡片驗證（走共用 validate card schema）", () => {
  it("價值卡缺 status → 錯誤（絕不腦補預設）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      cards: [{ type: "value", title: "缺少狀態的價值卡" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("非法 card type → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      cards: [{ type: "invalid_type", title: "測試卡" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("合法三類卡片 → 空錯誤清單", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      intentMd: "## 敘事",
      cards: [
        { type: "intent", title: "工具共享" },
        { type: "flow", title: "借還流程" },
        { type: "value", title: "互信假設", status: "assumption" },
      ],
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 矛盾驗證（pytest: TestContradictionsRendering 的紅例）
// ---------------------------------------------------------------------------

describe("validatePlan - 矛盾驗證（手動結構驗證，直譯 dossier.py）", () => {
  it("矛盾缺 description → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      contradictions: [{ resolved: false } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("矛盾缺 resolved → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      contradictions: [{ description: "只有描述" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("矛盾 axis 非法值 → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      contradictions: [{ description: "矛盾", resolved: false, axis: "invalidAxis" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("矛盾含未知欄位 → 錯誤（additionalProperties=false 精神）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      contradictions: [{ description: "矛盾", resolved: false, unknownField: "evil" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("合法矛盾（含 axis）→ 空錯誤清單", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      intentMd: "## 敘事",
      contradictions: [{ description: "商業價值矛盾", resolved: false, axis: "businessValue" }],
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 決策驗證（FR-36 三段）（改寫自 pytest: test_bad_decision_title/tradeoff——
// 舊 title/tradeoff 已改為 background/options/consequences）
// ---------------------------------------------------------------------------

describe("validatePlan - 決策 FR-36 三段驗證", () => {
  it("決策 background 空字串 → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      architectureMd: "## 架構",
      decisions: [{ background: "", options: "選 A", consequences: "承擔 B" }],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("決策缺 consequences → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      architectureMd: "## 架構",
      decisions: [{ background: "在選架構", options: "選 A" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("三段皆非空 → 空錯誤清單", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      architectureMd: "## 架構",
      decisions: [{ background: "在選架構", options: "選微服務、否單體", consequences: "運維變複雜" }],
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 質詰驗證（pytest: test_bad_severity_rejected）
// ---------------------------------------------------------------------------

describe("validatePlan - openChallenges 驗證", () => {
  it("severity 非法值（critical）→ 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      architectureMd: "## 架構",
      openChallenges: [
        { angle: "合法質詰", severity: "high", answered: false },
        { angle: "非法 severity", severity: "critical", answered: false } as never,
      ],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });

  it("answered 非布林 → 錯誤", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      architectureMd: "## 架構",
      openChallenges: [{ angle: "質詰", severity: "low", answered: "yes" } as never],
    };
    expect(validatePlan(plan, MINI_CATALOG).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 敘事段防清空（pytest: TestIntentNarrativeWipeGuard）——純函式化：既有敘事快照由
// existingIntentNarrative 傳入
// ---------------------------------------------------------------------------

describe("validatePlan - 敘事段防清空（fail-closed）", () => {
  it("既有敘事非空＋帶 cards 沒帶 intentMd → 錯誤含「整份重寫」", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      existingIntentNarrative: "## 意圖概述\n\n工具共享應用程式。",
      cards: [{ type: "flow", title: "借用流程" }],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("整份重寫"))).toBe(true);
  });

  it("既有敘事非空＋只帶 contradictions 沒帶 intentMd → 錯誤含 intent_md", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      existingIntentNarrative: "## 意圖概述\n\n工具共享應用程式。",
      contradictions: [{ description: "免費 vs 營收", resolved: false }],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("intent_md"))).toBe(true);
  });

  it("intentMd 帶空白字串等同沒帶 → 一樣報錯", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      existingIntentNarrative: "## 意圖概述\n\n工具共享。",
      intentMd: "   ",
      cards: [{ type: "flow", title: "借用流程" }],
    };
    expect(validatePlan(plan, MINI_CATALOG).some((e) => e.includes("整份重寫"))).toBe(true);
  });

  it("帶完整 intentMd（整份重寫）→ 通過", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      existingIntentNarrative: "## 舊敘事",
      intentMd: "## 意圖概述（更新）\n\n擴大到整個街區。",
      cards: [{ type: "flow", title: "借用流程" }],
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });

  it("全新卷宗（無既有敘事）帶 cards 沒帶 intentMd → 通過（回歸防護）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      cards: [{ type: "intent", title: "第一張卡" }],
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });

  it("既有敘事本來就空 → 不被擋（冪等）", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      existingIntentNarrative: "   ",
      cards: [{ type: "intent", title: "第一張卡" }],
    };
    expect(validatePlan(plan, MINI_CATALOG)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 不可變性：validatePlan 不改輸入
// ---------------------------------------------------------------------------

describe("validatePlan - 不可變性", () => {
  it("不修改傳入的 plan 或 catalog", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      diagrams: [bridgeEntry()],
    };
    const planSnapshot = structuredClone(plan);
    const catalogSnapshot = structuredClone(MINI_CATALOG);
    validatePlan(plan, MINI_CATALOG);
    expect(plan).toEqual(planSnapshot);
    expect(MINI_CATALOG).toEqual(catalogSnapshot);
  });
});
