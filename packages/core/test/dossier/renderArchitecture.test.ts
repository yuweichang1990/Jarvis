// renderArchitectureMd Vitest 案例——平移自 test_arch_writer.py 的 architecture.md 渲染
// 行為測資。未回應／已回應質詰渲染直譯自 dossier.py 的 _render_architecture_md（逐字
// 一致）；決策渲染改寫為 FR-36 三段結構（背景／選項含被否／後果，原為 **title**：
// tradeoff），FR-36 golden 見下方精確比對。
import { describe, expect, it } from "vitest";
import { renderArchitectureMd } from "../../src/dossier";
import type { DossierWritePlan } from "../../src/dossier";

const ROOT = "/dossier";

// ---------------------------------------------------------------------------
// 空 decisions/openChallenges → 兩節都在、佔位字樣正確（pytest:
// test_architecture_md_with_empty_decisions_and_challenges / _without_）
// ---------------------------------------------------------------------------

describe("renderArchitectureMd - 誠實佔位", () => {
  it("空 decisions/openChallenges → 兩節標題都在、佔位字樣正確，無已回應節", () => {
    const md = renderArchitectureMd({
      dossierRoot: ROOT,
      architectureMd: "## 架構說明\n\n這是測試用架構說明。",
      decisions: [],
      openChallenges: [],
    });
    expect(md).toContain("## 決定與取捨");
    expect(md).toContain("## 未回應質詰");
    expect(md).toContain("（尚無）");
    expect(md).toContain("（目前沒有）");
    expect(md).not.toContain("## 已回應質詰");
  });

  it("完全不帶 decisions/openChallenges → 兩節標題仍在", () => {
    const md = renderArchitectureMd({
      dossierRoot: ROOT,
      architectureMd: "## 架構說明\n\n只有自由文字。",
    });
    expect(md).toContain("## 決定與取捨");
    expect(md).toContain("## 未回應質詰");
    expect(md).toContain("（尚無）");
    expect(md).toContain("（目前沒有）");
  });
});

// ---------------------------------------------------------------------------
// 混合質詰（pytest: test_architecture_md_with_mixed_challenges）
// ---------------------------------------------------------------------------

describe("renderArchitectureMd - 質詰分配", () => {
  it("一未答一已答：未回應節只列未答含 severity、已回應節含 userResponse", () => {
    const md = renderArchitectureMd({
      dossierRoot: ROOT,
      architectureMd: "## 架構說明\n\n混合質詰測試。",
      openChallenges: [
        { angle: "資料一致性挑戰", severity: "high", answered: false },
        { angle: "單點故障風險", severity: "medium", answered: true, userResponse: "已決定使用主從複製解決" },
      ],
    });
    expect(md).toContain("## 未回應質詰");
    expect(md).toContain("資料一致性挑戰");
    expect(md).toContain("嚴重度：high");

    const unansweredStart = md.indexOf("## 未回應質詰");
    const answeredStart = md.indexOf("## 已回應質詰");
    const unansweredSection = answeredStart > 0 ? md.slice(unansweredStart, answeredStart) : md.slice(unansweredStart);
    expect(unansweredSection).not.toContain("單點故障風險");

    expect(md).toContain("## 已回應質詰");
    expect(md).toContain("單點故障風險");
    expect(md).toContain("已決定使用主從複製解決");
    expect(md).not.toContain("（目前沒有）");
  });
});

// ---------------------------------------------------------------------------
// FR-36 決策三段結構（改寫，golden 精確比對）
// ---------------------------------------------------------------------------

describe("renderArchitectureMd - FR-36 決策三段結構", () => {
  it("decisions 渲染為背景／選項（含被否方案）／後果三段（golden）", () => {
    const md = renderArchitectureMd({
      dossierRoot: ROOT,
      architectureMd: "## 架構說明\n\n決定渲染測試。",
      decisions: [
        {
          background: "在選微服務還是單體",
          options: "選微服務；否決單體（未來難拆）",
          consequences: "靈活擴展但增加運維複雜度",
        },
      ],
      openChallenges: [],
    });
    const expected = [
      "## 架構說明",
      "",
      "決定渲染測試。",
      "",
      "## 決定與取捨",
      "- **背景**：在選微服務還是單體",
      "  - **選項（含被否方案）**：選微服務；否決單體（未來難拆）",
      "  - **後果**：靈活擴展但增加運維複雜度",
      "",
      "## 未回應質詰",
      "（目前沒有）",
    ].join("\n");
    expect(md).toBe(expected);
  });

  it("多筆 decisions 各成一組三段", () => {
    const md = renderArchitectureMd({
      dossierRoot: ROOT,
      architectureMd: "## 架構",
      decisions: [
        { background: "B1", options: "O1", consequences: "C1" },
        { background: "B2", options: "O2", consequences: "C2" },
      ],
    });
    expect(md).toContain("- **背景**：B1");
    expect(md).toContain("  - **選項（含被否方案）**：O1");
    expect(md).toContain("  - **後果**：C1");
    expect(md).toContain("- **背景**：B2");
    expect(md).toContain("  - **後果**：C2");
    expect(md).not.toContain("（尚無）");
  });
});

// ---------------------------------------------------------------------------
// 自由文字保留在最前（pytest: test_architecture_md_free_text_preserved）
// ---------------------------------------------------------------------------

describe("renderArchitectureMd - 自由文字位置", () => {
  it("自由文字在兩個固定節之前", () => {
    const md = renderArchitectureMd({
      dossierRoot: ROOT,
      architectureMd: "## 架構設計\n\n這是自由文字段落，應出現在兩個固定節之前。",
      decisions: [],
      openChallenges: [],
    });
    const freePos = md.indexOf("這是自由文字段落");
    const decPos = md.indexOf("## 決定與取捨");
    const unchallPos = md.indexOf("## 未回應質詰");
    expect(freePos).toBeGreaterThanOrEqual(0);
    expect(freePos).toBeLessThan(decPos);
    expect(freePos).toBeLessThan(unchallPos);
  });
});

// ---------------------------------------------------------------------------
// 決定性（pytest: test_architecture_md_idempotent 的純函式面）
// ---------------------------------------------------------------------------

describe("renderArchitectureMd - 決定性", () => {
  it("同一 plan 連render兩次結果完全相同", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      architectureMd: "## 架構說明\n\n冪等測試。",
      decisions: [{ background: "在選事件驅動", options: "選事件驅動；否決同步呼叫", consequences: "解耦但增加除錯難度" }],
      openChallenges: [
        { angle: "如何處理分散式交易", severity: "high", answered: false },
        { angle: "快取失效策略", severity: "medium", answered: true, userResponse: "使用 TTL + 主動失效" },
      ],
    };
    expect(renderArchitectureMd(plan)).toBe(renderArchitectureMd(plan));
  });
});
