import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  NoRouteError,
  RouterRuleError,
  SchemaValidationError,
  route,
  type CatalogEntry,
  type IntentCategory,
  type Phase,
  type PerceptionSignal,
  type Rule,
} from "../src/router";

// Router Vitest 案例——逐條平移自 tests/test_router.py（src/jarvis/scripts/router.py 的 pytest 測資）。
// describe 區塊對應 Python 的 test class，註解標注對應的 pytest 測試名。
// 讀同一份 fixture（tests/fixtures/router/），確保兩邊期望值完全相同（任務卡 T-09 驗收要求）。
//
// 未平移的部分：Python 版 TestCLI（4 條：exit 0 命中、exit 3 無命中、exit 2 訊號 phase 非法、
// --help 範例）測的是獨立 CLI 腳本（argparse、subprocess、exit code），但 03-interfaces.md §3.1
// 把 TS 版定義為純函式 `route`，沒有 CLI 介面（與 T-10 ChallengeGate 同一豁免理由），故不平移。
// 其中 test_exit_2_on_invalid_signal_phase 驗的行為（訊號 phase 非法 → 拒絕）改寫成下方
// 「schema 驗證」區塊的直接單元測試，行為對應、只是不經過 subprocess。

const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../tests/fixtures/router",
);

const mockCatalog: CatalogEntry[] = JSON.parse(
  readFileSync(path.join(FIXTURE_DIR, "catalog.json"), "utf-8"),
);
const mockRules: Rule[] = JSON.parse(
  readFileSync(path.join(FIXTURE_DIR, "rules.json"), "utf-8"),
);

// 對應 Python 的 _signal() 輔助函式：建構合法 SessionState 訊號（三軸成熟度）。
function signal(
  phase: Phase,
  intentCategory: IntentCategory,
  paa = 0.5,
  uf = 0.5,
  bv = 0.5,
): PerceptionSignal {
  return {
    phase,
    intentCategory,
    axisMaturity: {
      problemAndAudience: paa,
      userFlow: uf,
      businessValue: bv,
    },
  };
}

// ---------------------------------------------------------------------------
// 情境一：arch_design + data + axisMaturity 全 0.8 → er + [data-flow]
// ---------------------------------------------------------------------------

describe("route - arch_design + data（對應 TestArchDesignDataRoute）", () => {
  // mini rules 中 rule 3（有 maturityGate 0.9）gate 未達（0.8 < 0.9），
  // 跳到 rule 4（無 gate）命中：primary=er、alternatives=[data-flow]。

  // pytest: test_primary_id
  it("primary.id 是 er", () => {
    const sig = signal("arch_design", "data", 0.8, 0.8, 0.8);
    const result = route(sig, mockRules, mockCatalog);
    expect(result.primary.id).toBe("er");
  });

  // pytest: test_alternatives_ids
  it("alternatives ids 是 [data-flow]", () => {
    const sig = signal("arch_design", "data", 0.8, 0.8, 0.8);
    const result = route(sig, mockRules, mockCatalog);
    expect(result.alternatives.map((a) => a.id)).toEqual(["data-flow"]);
  });
});

// ---------------------------------------------------------------------------
// 情境二：intent_open + intentCategory=unclear → bridge + 空備案
// ---------------------------------------------------------------------------

describe("route - intent_open（對應 TestIntentOpenRoute）", () => {
  // pytest: test_primary_id
  it("primary.id 是 bridge", () => {
    const sig = signal("intent_open", "unclear", 0.1, 0.1, 0.1);
    const result = route(sig, mockRules, mockCatalog);
    expect(result.primary.id).toBe("bridge");
  });

  // pytest: test_alternatives_empty
  it("alternatives 是空陣列", () => {
    const sig = signal("intent_open", "unclear", 0.1, 0.1, 0.1);
    const result = route(sig, mockRules, mockCatalog);
    expect(result.alternatives).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 情境三：決定性——同一輸入呼叫兩次結果深相等；回傳是深拷貝
// ---------------------------------------------------------------------------

describe("route - determinism（對應 TestDeterminism）", () => {
  // pytest: test_same_result_twice
  it("同輸入呼叫兩次結果深相等", () => {
    const sig = signal("arch_design", "data", 0.8, 0.8, 0.8);
    const resultA = route(sig, mockRules, mockCatalog);
    const resultB = route(sig, mockRules, mockCatalog);
    expect(resultA).toEqual(resultB);
  });

  // pytest: test_return_is_deep_copy
  it("修改回傳值不影響下一次呼叫（不可變原則：回傳 deep copy）", () => {
    const sig = signal("intent_open", "unclear");
    const result = route(sig, mockRules, mockCatalog);
    const originalId = result.primary.id;
    result.primary.id = "mutated"; // 就地改回傳值
    const result2 = route(sig, mockRules, mockCatalog);
    expect(result2.primary.id).toBe(originalId);
  });
});

// ---------------------------------------------------------------------------
// 情境四：maturityGate 門檻
// ---------------------------------------------------------------------------

describe("route - maturityGate（對應 TestMaturityGate）", () => {
  // pytest: test_gate_not_met_skips_rule
  // rule 3：arch_design + data + gate(problemAndAudience >= 0.9) → journey
  // rule 4：arch_design + data（無 gate）                         → er
  // 訊號 paa=0.5 → gate 未達 → rule 3 跳過 → rule 4 命中 → er
  it("maturityGate 未達 → 該規則跳過，繼續比對下一條（不是 journey）", () => {
    const sig = signal("arch_design", "data", 0.5, 0.5, 0.5);
    const result = route(sig, mockRules, mockCatalog);
    expect(result.primary.id).toBe("er");
  });

  // pytest: test_gate_met_rule_fires
  it("maturityGate 達到門檻 → rule 3 先命中（journey），不落到 rule 4", () => {
    const sig = signal("arch_design", "data", 0.95, 0.8, 0.8);
    const result = route(sig, mockRules, mockCatalog);
    expect(result.primary.id).toBe("journey");
  });
});

// ---------------------------------------------------------------------------
// 情境五：無命中 → NoRouteError
// ---------------------------------------------------------------------------

describe("route - 無命中（對應 TestNoRoute）", () => {
  // pytest: test_no_match_raises
  it("capability_split + capability → mini rules 無此組合 → NoRouteError", () => {
    const sig = signal("capability_split", "capability");
    expect(() => route(sig, mockRules, mockCatalog)).toThrow(NoRouteError);
  });
});

// ---------------------------------------------------------------------------
// 情境六：規則表不合法 → RouterRuleError（整份拒用）
// ---------------------------------------------------------------------------

describe("route - 規則表不合法（對應 TestInvalidRules）", () => {
  // pytest: test_nonexistent_primary_id
  it("primary 引用不存在於 catalog 的 id → RouterRuleError", () => {
    const badRules: Rule[] = [
      { when: { phase: "intent_open" }, primary: "ghost-id", alternatives: [] },
    ];
    const sig = signal("intent_open", "unclear");
    expect(() => route(sig, badRules, mockCatalog)).toThrow(RouterRuleError);
  });

  // pytest: test_nonexistent_alternative_id
  it("alternatives 中有不存在的 id → RouterRuleError", () => {
    const badRules: Rule[] = [
      { when: { phase: "intent_open" }, primary: "bridge", alternatives: ["ghost-alt"] },
    ];
    const sig = signal("intent_open", "unclear");
    expect(() => route(sig, badRules, mockCatalog)).toThrow(RouterRuleError);
  });

  // pytest: test_too_many_alternatives
  it("alternatives 超過 2 條 → RouterRuleError", () => {
    const badRules: Rule[] = [
      {
        when: { phase: "intent_open" },
        primary: "bridge",
        alternatives: ["journey", "er", "data-flow"], // 3 條，超限
      },
    ];
    const sig = signal("intent_open", "unclear");
    expect(() => route(sig, badRules, mockCatalog)).toThrow(RouterRuleError);
  });

  // pytest: test_invalid_phase_in_rules
  it("規則的 when.phase 非法 → RouterRuleError（整份拒用）", () => {
    const badRules = [
      { when: { phase: "not_a_phase" }, primary: "bridge", alternatives: [] },
    ] as unknown as Rule[];
    const sig = signal("intent_open", "unclear");
    expect(() => route(sig, badRules, mockCatalog)).toThrow(RouterRuleError);
  });

  // 追加（code-reviewer 發現）：規則整條缺 when 欄位時，防禦寫法要擋下原生
  // TypeError，改丟設計要的 RouterRuleError（對照 Python 版 rule.get("when", {})）。
  it("規則缺 when 欄位 → RouterRuleError（不是原生 TypeError）", () => {
    const badRules = [{ primary: "bridge", alternatives: [] }] as unknown as Rule[];
    const sig = signal("intent_open", "unclear");
    expect(() => route(sig, badRules, mockCatalog)).toThrow(RouterRuleError);
  });
});

// ---------------------------------------------------------------------------
// 情境七：signal 不合 schema → SchemaValidationError
//
// 新增（非 Python pytest 移植）：Python 版沒有針對 route() 直接呼叫的 schema 驗證單元測試
// （只有透過 CLI 的 test_exit_2_on_invalid_signal_phase 間接測到 phase 非法會失敗）。
// 因 Validate 模組（T-13，ajv 版）尚未落地，router.ts 內建了一份最小版 session schema 驗證
// （見 src/router.ts 檔頭「T-13 整合點」說明），故在此針對這份內建驗證邏輯本身補測試，
// 一併滿足任務卡「三種錯誤各有案例」的驗收要求。
// ---------------------------------------------------------------------------

describe("route - signal 不合 schema（新增，對應 CLI test_exit_2_on_invalid_signal_phase 的直接單元版）", () => {
  it("phase 不是合法列舉值 → SchemaValidationError", () => {
    const badSignal = {
      phase: "nope",
      intentCategory: "unclear",
      axisMaturity: { problemAndAudience: 0.1, userFlow: 0.1, businessValue: 0.1 },
    } as unknown as PerceptionSignal;
    expect(() => route(badSignal, mockRules, mockCatalog)).toThrow(SchemaValidationError);
  });

  it("intentCategory 不是合法列舉值 → SchemaValidationError", () => {
    const badSignal = {
      phase: "intent_open",
      intentCategory: "not_a_real_category",
      axisMaturity: { problemAndAudience: 0.1, userFlow: 0.1, businessValue: 0.1 },
    } as unknown as PerceptionSignal;
    expect(() => route(badSignal, mockRules, mockCatalog)).toThrow(SchemaValidationError);
  });

  it("缺少必填欄位（axisMaturity）→ SchemaValidationError", () => {
    const badSignal = {
      phase: "intent_open",
      intentCategory: "unclear",
    } as unknown as PerceptionSignal;
    expect(() => route(badSignal, mockRules, mockCatalog)).toThrow(SchemaValidationError);
  });

  it("axisMaturity 數值超出 0 到 1 範圍 → SchemaValidationError", () => {
    const badSignal = {
      phase: "intent_open",
      intentCategory: "unclear",
      axisMaturity: { problemAndAudience: 1.5, userFlow: 0.1, businessValue: 0.1 },
    } as unknown as PerceptionSignal;
    expect(() => route(badSignal, mockRules, mockCatalog)).toThrow(SchemaValidationError);
  });

  it("頂層有未知欄位 → SchemaValidationError（additionalProperties: false）", () => {
    const badSignal = {
      phase: "intent_open",
      intentCategory: "unclear",
      axisMaturity: { problemAndAudience: 0.1, userFlow: 0.1, businessValue: 0.1 },
      unknownField: "should not be here",
    } as unknown as PerceptionSignal;
    expect(() => route(badSignal, mockRules, mockCatalog)).toThrow(SchemaValidationError);
  });
});

// ---------------------------------------------------------------------------
// 情境八：不改輸入（新增，任務卡 T-09 明確要求：「回傳深拷貝、不改輸入（寫測試驗證）」）
//
// Python pytest 只驗證「修改回傳值不影響下一次呼叫」（情境三），未直接驗證 route() 本身
// 不會就地修改傳入的 rules／catalog 引數。任務卡把這條列為獨立驗收項，故在此新增。
// ---------------------------------------------------------------------------

describe("route - 不修改輸入引數（新增，任務卡明確要求）", () => {
  it("呼叫 route 不會修改傳入的 catalog", () => {
    const catalogSnapshot = structuredClone(mockCatalog);
    route(signal("intent_open", "unclear"), mockRules, mockCatalog);
    expect(mockCatalog).toEqual(catalogSnapshot);
  });

  it("呼叫 route 不會修改傳入的 rules", () => {
    const rulesSnapshot = structuredClone(mockRules);
    route(signal("intent_open", "unclear"), mockRules, mockCatalog);
    expect(mockRules).toEqual(rulesSnapshot);
  });

  it("修改回傳的 primary 物件不影響 catalog 原始資料（非同一參考）", () => {
    const result = route(signal("intent_open", "unclear"), mockRules, mockCatalog);
    result.primary.id = "mutated";
    const catalogEntry = mockCatalog.find((entry) => entry.id === "bridge");
    expect(catalogEntry?.id).toBe("bridge");
  });
});

// ---------------------------------------------------------------------------
// 情境九：FR-43——架構半開場保證系統脈絡圖（讀真實 assets 規則）
//
// 有別於上面的 mini fixture 案例，這一組刻意讀真實 assets/router-rules.json +
// catalog.json：FR-43 規則是 T-19 的交付物本身，回歸鎖在出貨實檔上。
// 「無脈絡圖才出、已有就不疊加」由引擎最少圖原則守（同 bridge 的 FR-10）；
// 路由規則只把「進入架構半、尚無特定架構意圖」的訊號映到 c4-context。
// ---------------------------------------------------------------------------

const ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../assets",
);
const realCatalog: CatalogEntry[] = JSON.parse(
  readFileSync(path.join(ASSETS_DIR, "catalog.json"), "utf-8"),
);
const realRules: Rule[] = JSON.parse(
  readFileSync(path.join(ASSETS_DIR, "router-rules.json"), "utf-8"),
);

describe("route - FR-43 架構半開場保證 c4-context（真實 assets 規則）", () => {
  it("arch_design + 一般意圖（unclear）→ c4-context", () => {
    const result = route(signal("arch_design", "unclear", 0.8, 0.8, 0.8), realRules, realCatalog);
    expect(result.primary.id).toBe("c4-context");
    expect(result.alternatives).toEqual([]);
  });

  it("特定 arch_design 意圖仍先命中（FR-43 規則排其後）：data→er、structure→high-level-arch", () => {
    expect(
      route(signal("arch_design", "data", 0.8, 0.8, 0.8), realRules, realCatalog).primary.id,
    ).toBe("er");
    expect(
      route(signal("arch_design", "structure", 0.8, 0.8, 0.8), realRules, realCatalog).primary.id,
    ).toBe("high-level-arch");
  });
});
