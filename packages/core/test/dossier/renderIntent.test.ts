// renderIntentMd Vitest 案例——平移自 test_cards.py 中「intent.md 渲染」的行為測資
// （三類卡片區塊、矛盾區塊、unresolvedFields、howToVerify／doneLooksLike、只帶
// contradictions、向後相容），直譯自 dossier.py 的 _render_intent_md（逐字一致）。
// 新增：FR-42 限制條件節（改寫，golden）。
import { describe, expect, it } from "vitest";
import { renderIntentMd } from "../../src/dossier";
import type { DossierWritePlan } from "../../src/dossier";

const ROOT = "/dossier";

// ---------------------------------------------------------------------------
// unresolvedFields（pytest: TestUnresolvedFieldsRendering）
// ---------------------------------------------------------------------------

describe("renderIntentMd - unresolvedFields", () => {
  it("含 unresolvedFields 的卡片渲染出「待釐清」字樣與所有欄位名", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n工具共享應用程式。",
      cards: [
        { type: "intent", title: "目標使用者", body: "社區居民", unresolvedFields: ["年齡層", "地理範圍"] },
      ],
    });
    expect(md).toContain("待釐清");
    expect(md).toContain("年齡層");
    expect(md).toContain("地理範圍");
  });

  it("多個 unresolvedFields 全部出現", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "flow", title: "歸還流程", unresolvedFields: ["逾期如何處理", "信評機制", "押金"] }],
    });
    expect(md).toContain("逾期如何處理");
    expect(md).toContain("信評機制");
    expect(md).toContain("押金");
  });
});

// ---------------------------------------------------------------------------
// 三類卡片各入對區塊（pytest: TestCardSections）
// ---------------------------------------------------------------------------

describe("renderIntentMd - 三類卡片區塊", () => {
  it("意圖卡落在「## 意圖卡」區塊，不跑到別的區塊", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "intent", title: "解決工具閒置", body: "讓鄰居共享工具" }],
    });
    const intentPos = md.indexOf("## 意圖卡");
    const flowPos = md.indexOf("## 流程卡");
    expect(intentPos).toBeGreaterThanOrEqual(0);
    expect(flowPos).toBeGreaterThan(intentPos);
    expect(md.slice(intentPos, flowPos)).toContain("解決工具閒置");
    expect(md.slice(flowPos)).not.toContain("解決工具閒置");
  });

  it("流程卡落在「## 流程卡」區塊", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "flow", title: "借用流程", body: "搜尋→預約→取用→歸還" }],
    });
    const flowPos = md.indexOf("## 流程卡");
    const valuePos = md.indexOf("## 價值假設卡");
    expect(md.slice(flowPos, valuePos)).toContain("借用流程");
  });

  it("價值卡顯示狀態標記「假設」", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "value", title: "鄰里互信假設", status: "assumption" }],
    });
    const valuePos = md.indexOf("## 價值假設卡");
    expect(md.slice(valuePos)).toContain("鄰里互信假設");
    expect(md.slice(valuePos)).toContain("假設");
  });

  it("已驗證價值卡顯示「已驗證」", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "value", title: "付費假設", status: "validated" }],
    });
    expect(md).toContain("已驗證");
  });

  it("只要 cards 存在，三個固定區塊標題都出現（即使某類無卡）", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "intent", title: "唯一一張意圖卡" }],
    });
    expect(md).toContain("## 意圖卡");
    expect(md).toContain("## 流程卡");
    expect(md).toContain("## 價值假設卡");
  });

  it("三類卡同時存在時各落對應區塊，順序固定", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n工具共享。",
      cards: [
        { type: "intent", title: "工具共享意圖" },
        { type: "flow", title: "借還流程" },
        { type: "value", title: "互信假設", status: "assumption" },
      ],
    });
    const intentPos = md.indexOf("## 意圖卡");
    const flowPos = md.indexOf("## 流程卡");
    const valuePos = md.indexOf("## 價值假設卡");
    expect(intentPos).toBeLessThan(flowPos);
    expect(flowPos).toBeLessThan(valuePos);
    expect(md.slice(intentPos, flowPos)).toContain("工具共享意圖");
    expect(md.slice(flowPos, valuePos)).toContain("借還流程");
    expect(md.slice(valuePos)).toContain("互信假設");
  });
});

// ---------------------------------------------------------------------------
// 矛盾渲染（pytest: TestContradictionsRendering 正向 + TestContradictionsWithoutCards）
// ---------------------------------------------------------------------------

describe("renderIntentMd - 矛盾區塊", () => {
  it("提供 contradictions 時出現「## 矛盾（點名紀錄）」與描述", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [],
      contradictions: [{ description: "主打鄰里互信 vs. 陌生人也能借", resolved: false }],
    });
    expect(md).toContain("## 矛盾（點名紀錄）");
    expect(md).toContain("主打鄰里互信 vs. 陌生人也能借");
  });

  it("resolved=true 標「（已解）」，false 不標", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [],
      contradictions: [
        { description: "技術選型矛盾", resolved: true },
        { description: "商業模式矛盾", resolved: false },
      ],
    });
    expect(md).toContain("技術選型矛盾（已解）");
    expect(md).not.toContain("商業模式矛盾（已解）");
    expect(md).toContain("商業模式矛盾");
  });

  it("未提供 contradictions 鍵時不出現矛盾區塊", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      cards: [{ type: "intent", title: "工具共享" }],
    });
    expect(md).not.toContain("## 矛盾");
  });

  it("只帶 contradictions（沒有 cards 鍵）也渲染矛盾區塊", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      contradictions: [{ description: "escalation 排人工 vs 主管信要 owner", resolved: false }],
    });
    expect(md).toContain("## 矛盾（點名紀錄）");
    expect(md).toContain("escalation 排人工 vs 主管信要 owner");
  });

  it("帶 intentMd＋contradictions（沒有 cards）→ 敘事段與矛盾區塊都在", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n內部客訴分流系統。",
      contradictions: [{ description: "全自動分流 vs 保留人工回覆", resolved: true }],
    });
    expect(md).toContain("內部客訴分流系統");
    expect(md).toContain("全自動分流 vs 保留人工回覆（已解）");
  });
});

// ---------------------------------------------------------------------------
// FR-34／FR-35 新選填欄位渲染（pytest: TestNewOptionalFieldRendering）
// ---------------------------------------------------------------------------

describe("renderIntentMd - FR-34/FR-35 新選填欄位", () => {
  it("value 卡 howToVerify 以「（怎麼驗：...）」渲染", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n全家記帳 App。",
      cards: [
        {
          type: "value",
          title: "看得到花費就會省錢",
          status: "assumption",
          howToVerify: "先問太太上次想省錢缺的是不是看到數字",
        },
      ],
    });
    expect(md).toContain("怎麼驗：先問太太上次想省錢缺的是不是看到數字");
  });

  it("flow 卡 doneLooksLike 以「（成了的樣子：...）」渲染", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n全家記帳 App。",
      cards: [{ type: "flow", title: "三秒記完一筆", doneLooksLike: "超市結完帳走到停車場前記完" }],
    });
    expect(md).toContain("成了的樣子：超市結完帳走到停車場前記完");
  });
});

// ---------------------------------------------------------------------------
// 向後相容（pytest: TestBackwardCompatibility）
// ---------------------------------------------------------------------------

describe("renderIntentMd - 向後相容", () => {
  it("沒有 cards／contradictions 鍵時，intent.md 等於 intentMd 文字（不加卡片區塊）", () => {
    const md = renderIntentMd({ dossierRoot: ROOT, intentMd: "## 純文字意圖描述" });
    expect(md).toBe("## 純文字意圖描述");
    expect(md).not.toContain("## 意圖卡");
    expect(md).not.toContain("## 流程卡");
    expect(md).not.toContain("## 價值假設卡");
  });
});

// ---------------------------------------------------------------------------
// FR-42 限制條件節（改寫，golden）
// ---------------------------------------------------------------------------

describe("renderIntentMd - FR-42 限制條件節", () => {
  it("提供 constraints 時附「## 限制條件」節，逐條列出", () => {
    const md = renderIntentMd({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n全家記帳 App。",
      constraints: ["預算：免費工具優先", "時程：兩個月內上線"],
    });
    expect(md).toContain("## 限制條件");
    expect(md).toContain("- 預算：免費工具優先");
    expect(md).toContain("- 時程：兩個月內上線");
  });

  it("未提供 constraints 時不出現限制條件節", () => {
    const md = renderIntentMd({ dossierRoot: ROOT, intentMd: "## 意圖概述\n\n只有敘事。" });
    expect(md).not.toContain("## 限制條件");
  });
});

// ---------------------------------------------------------------------------
// 決定性（同輸入必同輸出）——支撐檔案級冪等（app commitPlan）
// ---------------------------------------------------------------------------

describe("renderIntentMd - 決定性", () => {
  it("同一 plan 連render兩次結果完全相同", () => {
    const plan: DossierWritePlan = {
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n工具共享。",
      cards: [
        { type: "intent", title: "工具共享意圖", body: "鄰里工具共享" },
        { type: "flow", title: "借還流程", unresolvedFields: ["逾期費用", "押金機制"] },
        { type: "value", title: "互信假設", status: "assumption" },
      ],
      contradictions: [
        { description: "鄰里互信 vs 陌生人開放", resolved: false },
        { description: "免費服務 vs 永續營收", resolved: true },
      ],
    };
    expect(renderIntentMd(plan)).toBe(renderIntentMd(plan));
  });
});
