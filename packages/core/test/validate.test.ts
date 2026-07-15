/**
 * Validate（packages/core/src/validate.ts）的 Vitest 測試——既有案例平移自
 * tests/test_schemas.py（src/jarvis/scripts/lib/schema.py 的 pytest 測資），
 * 驗證引擎換成 ajv（JSON Schema draft 2020-12），行為介面對照
 * docs/devplan-app-v1/03-interfaces.md §3.5。
 *
 * 對照範圍：Python 版涵蓋 session／catalog／stage-guide／anchored-gesture／card
 * 五種 schema 名；anchored-gesture 屬技能形態反寫引擎專用（T-31 隨該引擎一起退役），
 * 不在 T-13 的六份 schema 之列，故不平移。改為新增 scene-digest 與 skeleton-draft
 * 兩份 T-04 新立 schema 的測試（Python 版沒有對應案例，因為那兩份 schema 只服務
 * app 形態）。session 的合法 fixture 讀同一份 tests/fixtures/session-valid.json，
 * 確保兩形態期望值一致（對照 router.test.ts 共用 fixture 的作法）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SchemaValidationError, validate, type SchemaName } from "../src/validate";

const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../tests/fixtures",
);

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(path.join(FIXTURE_DIR, name), "utf-8"));
}

// 呼叫 fn，斷言它會丟 SchemaValidationError 並回傳其訊息（供逐字檢查用）；
// 沒丟出例外則讓測試本身失敗，不靜默放行。
function throwsWith(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      return err.message;
    }
    throw err;
  }
  throw new Error("預期會丟出 SchemaValidationError，但沒有丟出任何例外");
}

// ---------------------------------------------------------------------------
// session（對照 Python TestSession 系列）
// ---------------------------------------------------------------------------

describe("validate - session", () => {
  // pytest: test_valid_session_passes_and_returns_copy
  it("合法 session 驗證通過，回傳 deep copy（修改回傳值不影響原件）", () => {
    const obj = loadFixture("session-valid.json") as Record<string, unknown>;
    const result = validate<Record<string, unknown>>(obj, "session");
    expect(result).toEqual(obj);
    expect(result).not.toBe(obj);
    result["phase"] = "ops";
    expect(obj["phase"]).toBe("arch_design");
  });

  // pytest: test_bad_phase_enum_rejected
  it("phase 非合法列舉值 → 拒絕，訊息含 phase 路徑", () => {
    const obj = loadFixture("session-bad-enum.json");
    expect(() => validate(obj, "session")).toThrow(SchemaValidationError);
    expect(() => validate(obj, "session")).toThrow(/phase/);
  });

  // pytest: test_maturity_out_of_range_rejected
  it("axisMaturity 數值超出 0 到 1 範圍 → 拒絕", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.axisMaturity.userFlow = 1.5;
    expect(() => validate(obj, "session")).toThrow(/userFlow/);
  });

  // pytest: test_missing_required_axis_rejected
  it("缺少必填的軸 → 拒絕", () => {
    const obj = loadFixture("session-valid.json") as any;
    delete obj.axisMaturity.businessValue;
    expect(() => validate(obj, "session")).toThrow(SchemaValidationError);
  });

  // pytest: test_value_card_requires_status（嵌在 session.cards 內的 if/then）
  it("value 卡缺 status → 拒絕（絕不腦補預設）", () => {
    const obj = loadFixture("session-valid.json") as any;
    delete obj.cards[0].status;
    expect(() => validate(obj, "session")).toThrow(/status/);
  });

  // pytest: test_unknown_top_level_field_rejected
  it("頂層有未知欄位 → 拒絕（additionalProperties: false）", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.surprise = true;
    expect(() => validate(obj, "session")).toThrow(SchemaValidationError);
  });

  // pytest: test_session_accepts_challenge_consent
  it("接受 challengeConsent 欄位", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.challengeConsent = true;
    expect(() => validate(obj, "session")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// session.turnSignals（D7 追加，選填）：逐輪感知訊號的累積軌跡，
// 供 golden set 重放做逐輪基準；舊 session 檔沒有此欄位必須照樣通過。
// ---------------------------------------------------------------------------

function turnSignal(turn = 1): Record<string, unknown> {
  return {
    turn,
    phase: "intent_open",
    axisMaturity: { problemAndAudience: 0.2, userFlow: 0.1, businessValue: 0.1 },
  };
}

describe("validate - session.turnSignals（D7 逐輪訊號，選填、向後相容）", () => {
  it("正例：帶 turnSignals（含選填 intentCategory）通過", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.turnSignals = [turnSignal(1), { ...turnSignal(2), intentCategory: "who_or_pain" }];
    expect(() => validate(obj, "session")).not.toThrow();
  });

  it("向後相容：舊 session 檔（無 turnSignals）照樣通過", () => {
    const obj = loadFixture("session-valid.json") as any;
    expect(obj.turnSignals).toBeUndefined();
    expect(() => validate(obj, "session")).not.toThrow();
  });

  it("反例：輪次序號從 1 起算，0 → 拒絕", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.turnSignals = [turnSignal(0)];
    expect(() => validate(obj, "session")).toThrow(/turnSignals/);
  });

  it("反例：訊號裡三軸缺一軸 → 拒絕", () => {
    const obj = loadFixture("session-valid.json") as any;
    const signal = turnSignal() as any;
    delete signal.axisMaturity.businessValue;
    obj.turnSignals = [signal];
    expect(() => validate(obj, "session")).toThrow(SchemaValidationError);
  });

  it("反例：訊號內出現未知欄位 → 拒絕（additionalProperties: false）", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.turnSignals = [{ ...turnSignal(), surprise: true }];
    expect(() => validate(obj, "session")).toThrow(SchemaValidationError);
  });
});

// ---------------------------------------------------------------------------
// card（standalone schema）：if/then 正反例，FR-26 授權來源
// ---------------------------------------------------------------------------

describe("validate - card（if/then：value 卡必填 status，FR-26）", () => {
  it("正例：value 卡帶 status 通過", () => {
    expect(() =>
      validate({ type: "value", title: "鄰居願意外借工具", status: "assumption" }, "card"),
    ).not.toThrow();
  });

  it("反例：value 卡缺 status → 拒絕", () => {
    expect(() => validate({ type: "value", title: "鄰居願意外借工具" }, "card")).toThrow(
      SchemaValidationError,
    );
    expect(() => validate({ type: "value", title: "鄰居願意外借工具" }, "card")).toThrow(
      /status/,
    );
  });

  it("非 value 型卡不受 if/then 牽制，可省略 status", () => {
    expect(() => validate({ type: "flow", title: "使用者流程" }, "card")).not.toThrow();
  });

  // FR-34／FR-35：兩個新選填欄位（howToVerify 屬 value 卡、doneLooksLike 屬 flow 卡）
  it("正例：value 卡帶 howToVerify（FR-34）通過", () => {
    expect(() =>
      validate(
        { type: "value", title: "看得到花費就會省錢", status: "assumption", howToVerify: "先問太太上次想省錢缺什麼" },
        "card",
      ),
    ).not.toThrow();
  });

  it("正例：flow 卡帶 doneLooksLike（FR-35）通過", () => {
    expect(() =>
      validate({ type: "flow", title: "三秒記完一筆", doneLooksLike: "超市結完帳走到停車場前記完" }, "card"),
    ).not.toThrow();
  });

  it("向後相容：不帶新欄位的舊卡片照樣通過新 card schema", () => {
    expect(() => validate({ type: "value", title: "舊卡片", status: "validated" }, "card")).not.toThrow();
  });

  it("additionalProperties 仍生效：加兩個選填欄位不等於放行任意欄位", () => {
    expect(() => validate({ type: "flow", title: "T", bogusField: "x" }, "card")).toThrow(
      SchemaValidationError,
    );
  });
});

// ---------------------------------------------------------------------------
// catalog（對照 Python TestCatalog）：if/then 正反例（ADR-3）
// ---------------------------------------------------------------------------

function catalogEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "bridge",
    name: "開場橋接圖",
    half: "intent",
    phase: "intent_open",
    mermaidType: "flowchart",
    fidelity: "approximate",
    approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似",
    seed: "none",
    priority: "P0",
    ...overrides,
  };
}

describe("validate - catalog（if/then：approximate 必填 approxNote，ADR-3）", () => {
  // pytest: test_valid_catalog_entry_passes
  it("合法 catalog 條目通過", () => {
    expect(() => validate([catalogEntry()], "catalog")).not.toThrow();
  });

  // pytest: test_approximate_without_approx_note_rejected
  it("反例：fidelity=approximate 缺 approxNote → 拒絕", () => {
    const entry = catalogEntry();
    delete entry["approxNote"];
    expect(() => validate([entry], "catalog")).toThrow(/approxNote/);
  });

  // pytest: test_native_entry_without_note_passes
  it("正例：fidelity=native 可省略 approxNote", () => {
    const entry = catalogEntry({
      id: "er",
      name: "ER 圖",
      half: "architecture",
      phase: "arch_design",
      mermaidType: "erDiagram",
      fidelity: "native",
      seed: "medium",
      priority: "P2",
    });
    delete entry["approxNote"];
    expect(() => validate([entry], "catalog")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// stage-guide（對照 Python TestStageGuide）
// ---------------------------------------------------------------------------

function stageGuide(): Record<string, unknown> {
  return {
    stageId: "intent_open",
    version: "v1",
    goal: "讓使用者說出想做什麼、為誰、解決什麼痛",
    notGoals: ["別問技術/實作"],
    referenceQuestions: ["用你自己的話跟我說，你想做什麼？"],
    hardRails: ["每輪只問一個問題"],
    fallback: "退回 referenceQuestions 第一條",
  };
}

describe("validate - stage-guide", () => {
  // pytest: test_valid_stage_guide_passes
  it("合法 stage-guide 通過", () => {
    expect(() => validate(stageGuide(), "stage-guide")).not.toThrow();
  });

  // pytest: test_stage_guide_missing_fallback_rejected
  it("缺 fallback → 拒絕", () => {
    const guide = stageGuide();
    delete guide["fallback"];
    expect(() => validate(guide, "stage-guide")).toThrow(/fallback/);
  });
});

// ---------------------------------------------------------------------------
// scene-digest（T-04 新立，無 Python 對應案例，依 04-data §3.4 正典新寫）
// ---------------------------------------------------------------------------

function sceneDigest(): Record<string, unknown> {
  return {
    nodes: [{ id: "n1", shape: "rectangle", semanticKey: "bridge/使用者", text: "使用者" }],
    edges: [{ from: "n1", to: "n1", label: "自迴圈（測試用）" }],
    groups: [{ id: "g1", memberIds: ["n1"] }],
    meta: { elementCount: 1, truncated: false },
  };
}

describe("validate - scene-digest", () => {
  it("合法場景摘要通過", () => {
    expect(() => validate(sceneDigest(), "scene-digest")).not.toThrow();
  });

  it("缺必填的 meta → 拒絕", () => {
    const digest = sceneDigest();
    delete digest["meta"];
    expect(() => validate(digest, "scene-digest")).toThrow(/meta/);
  });

  it("節點缺必填的 shape → 拒絕", () => {
    const digest = sceneDigest();
    (digest["nodes"] as Array<Record<string, unknown>>)[0] = { id: "n1" };
    expect(() => validate(digest, "scene-digest")).toThrow(SchemaValidationError);
  });

  it("頂層有未知欄位 → 拒絕（additionalProperties: false）", () => {
    const digest = sceneDigest();
    digest["surprise"] = true;
    expect(() => validate(digest, "scene-digest")).toThrow(SchemaValidationError);
  });
});

// ---------------------------------------------------------------------------
// skeleton-draft（T-04 新立，二選一 oneOf；ADR-12 的 approxNote 出生紀錄）
// ---------------------------------------------------------------------------

describe("validate - skeleton-draft", () => {
  it("mermaid 變體：合法通過", () => {
    const draft = { format: "mermaid", source: "flowchart TD; A-->B", title: "橋接圖：測試" };
    expect(() => validate(draft, "skeleton-draft")).not.toThrow();
  });

  it("skeleton 變體：合法通過（含必填 approxNote）", () => {
    const draft = {
      format: "skeleton",
      elements: [{ semanticKey: "bridge/A", type: "rectangle" }],
      title: "橋接圖：測試",
      approxNote: "skeleton 直出，近似圖起草",
    };
    expect(() => validate(draft, "skeleton-draft")).not.toThrow();
  });

  it("skeleton 變體缺 approxNote → 拒絕（ADR-12 出生紀錄必填）", () => {
    const draft = {
      format: "skeleton",
      elements: [{ semanticKey: "bridge/A", type: "rectangle" }],
      title: "橋接圖：測試",
    };
    expect(() => validate(draft, "skeleton-draft")).toThrow(SchemaValidationError);
  });

  it("format 不是 mermaid 或 skeleton 之一 → 拒絕（oneOf 皆不合）", () => {
    const draft = { format: "png", title: "不合法" };
    expect(() => validate(draft, "skeleton-draft")).toThrow(SchemaValidationError);
  });
});

// ---------------------------------------------------------------------------
// registry（F4 第七份 schema；元件戶口名簿 .design/registry.json）
// ---------------------------------------------------------------------------

function registryEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    entityKey: "使用者",
    displayName: "使用者",
    signature: { color: "#2d6cdf", shape: "rounded-rect" },
    ...overrides,
  };
}

function registryDoc(entries: Record<string, unknown>[] = [registryEntry()]): Record<string, unknown> {
  return { version: 1, entities: entries };
}

describe("validate - registry（跨圖身分名冊）", () => {
  it("正例：合法名簿（含選填 role）通過", () => {
    expect(() =>
      validate(registryDoc([registryEntry({ role: "data", signature: { color: "#b3261e", shape: "cylinder" } })]), "registry"),
    ).not.toThrow();
  });

  it("正例：空名冊通過（尚無任何身分）", () => {
    expect(() => validate(registryDoc([]), "registry")).not.toThrow();
  });

  it("反例：version 不是 1 → 拒絕", () => {
    expect(() => validate(registryDoc(), "registry")).not.toThrow();
    const bad = { ...registryDoc(), version: 2 };
    expect(() => validate(bad, "registry")).toThrow(/version/);
  });

  it("反例：條目缺 signature → 拒絕", () => {
    const entry = registryEntry();
    delete entry["signature"];
    expect(() => validate(registryDoc([entry]), "registry")).toThrow(/signature/);
  });

  it("反例：色票非六位十六進位 → 拒絕（pattern）", () => {
    const entry = registryEntry({ signature: { color: "red", shape: "rounded-rect" } });
    expect(() => validate(registryDoc([entry]), "registry")).toThrow(/color/);
  });

  it("反例：shape 非合法列舉 → 拒絕", () => {
    const entry = registryEntry({ signature: { color: "#2d6cdf", shape: "hexagon" } });
    expect(() => validate(registryDoc([entry]), "registry")).toThrow(/shape/);
  });

  it("反例：role 非合法列舉 → 拒絕", () => {
    const entry = registryEntry({ role: "widget" });
    expect(() => validate(registryDoc([entry]), "registry")).toThrow(/role/);
  });

  it("反例：條目有未知欄位 → 拒絕（additionalProperties: false）", () => {
    const entry = registryEntry({ surprise: true });
    expect(() => validate(registryDoc([entry]), "registry")).toThrow(SchemaValidationError);
  });

  it("反例：頂層有未知欄位 → 拒絕", () => {
    const bad = { ...registryDoc(), surprise: true };
    expect(() => validate(bad, "registry")).toThrow(SchemaValidationError);
  });
});

// ---------------------------------------------------------------------------
// 驗證器本身：七份 schema 名都可查驗 + 未知名稱 fail-closed
// ---------------------------------------------------------------------------

describe("validate - schema 名查驗", () => {
  const validFixtureBySchema: Record<SchemaName, unknown> = {
    session: loadFixture("session-valid.json"),
    card: { type: "flow", title: "使用者流程" },
    catalog: [catalogEntry()],
    "stage-guide": stageGuide(),
    "scene-digest": sceneDigest(),
    "skeleton-draft": { format: "mermaid", source: "flowchart TD; A-->B", title: "測試圖" },
    registry: registryDoc(),
  };

  it.each(Object.keys(validFixtureBySchema) as SchemaName[])(
    "schema 名 %s 可查驗且能驗證合法資料",
    (name) => {
      expect(() => validate(validFixtureBySchema[name], name)).not.toThrow();
    },
  );

  // pytest: test_unknown_schema_name_fail_closed
  it("未知 schema 名 → fail-closed，訊息列出可用名單", () => {
    expect(() => validate({}, "nonexistent" as unknown as SchemaName)).toThrow(
      SchemaValidationError,
    );
    expect(() => validate({}, "nonexistent" as unknown as SchemaName)).toThrow(
      /未知的 schema/,
    );
    const message = throwsWith(() => validate({}, "nonexistent" as unknown as SchemaName));
    for (const name of [
      "session",
      "card",
      "catalog",
      "stage-guide",
      "scene-digest",
      "skeleton-draft",
      "registry",
    ]) {
      expect(message).toContain(name);
    }
  });
});

// ---------------------------------------------------------------------------
// 錯誤訊息紀律：只含路徑與欄位名，不回顯使用者資料值或金鑰（03-interfaces §3.5）
// ---------------------------------------------------------------------------

describe("validate - 錯誤訊息不回顯資料值", () => {
  it("enum 不合法時，訊息不含被拒絕的原始值（可能是金鑰或長文）", () => {
    const secret = "sk-ant-fake-secret-should-not-leak-into-error-message";
    const message = throwsWith(() => validate({ type: secret, title: "T" }, "card"));
    expect(message).not.toContain(secret);
  });

  it("additionalProperties 錯誤只揭露多餘欄位的『名稱』，不含其值", () => {
    const secretValue = "整段不該被回顯的使用者長文內容ABC123";
    const message = throwsWith(() =>
      validate({ type: "flow", title: "T", leakyField: secretValue }, "card"),
    );
    expect(message).toContain("leakyField");
    expect(message).not.toContain(secretValue);
  });
});

// ---------------------------------------------------------------------------
// 多條錯誤逐條列出（對照 Python test_multiple_errors_all_listed_with_paths 等）
// ---------------------------------------------------------------------------

describe("validate - 多條錯誤逐條列出", () => {
  it("多條錯誤 → 訊息逐條列出，每條含 JSON 路徑，並註明總數", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.phase = "nope";
    obj.intentCategory = "nope";
    obj.axisMaturity.userFlow = 1.5;
    const msg = throwsWith(() => validate(obj, "session"));
    expect(msg).toContain("共 3 條錯誤");
    expect(msg).toContain("$.phase");
    expect(msg).toContain("$.intentCategory");
    expect(msg).toContain("$.axisMaturity.userFlow");
  });

  it("第一條錯的路徑資訊保持在訊息最前（第一行）", () => {
    const obj = loadFixture("session-valid.json") as any;
    obj.phase = "nope";
    obj.axisMaturity.userFlow = 1.5;
    const firstLine = throwsWith(() => validate(obj, "session")).split("\n")[0];
    expect(firstLine.startsWith("session: $.")).toBe(true);
  });

  it("錯誤超過 10 條 → 只列前 10 條，並註明還剩幾條沒列", () => {
    const msg = throwsWith(() => validate([{}, {}], "catalog"));
    expect(msg).toContain("  10. ");
    expect(msg).not.toContain("  11. ");
    expect(msg).toContain("未列出");
  });
});
