// renderReadme Vitest 案例——直譯自 dossier.py 的 _generate_readme（文件存在狀態＋
// 圖表清單），改寫加上 FR-39 導讀段（產品定位句、建議閱讀順序、最後更新日）。圖表列
// 隨 DiagramEntry 改形（file→sceneFile）。
//
// 純函式化：原版 _generate_readme 讀磁碟判斷 intent.md／architecture.md 是否存在、並
// merge 累積的 diagrams.json；TS 版純函式改由 plan 推導——intent.md「存在」＝本計畫會
// 寫它（有 intentMd／cards／contradictions／constraints），architecture.md「存在」＝有
// architectureMd；圖表清單 = plan.diagrams（累積移交引擎 SessionState 維護）。
import { describe, expect, it } from "vitest";
import { renderReadme } from "../../src/dossier";
import type { DiagramEntry } from "../../src/dossier";

const ROOT = "/dossier";

const BRIDGE_DIAGRAM: DiagramEntry = {
  catalogId: "bridge",
  name: "開場橋接圖",
  sceneFile: "diagrams/00-bridge.scene.json",
  exports: { svg: "diagrams/00-bridge.svg" },
  approxNote: "無原生橋接圖型別，以 4 欄 flowchart 近似",
};

// ---------------------------------------------------------------------------
// bridge 列 + approxNote（pytest: test_readme_contains_bridge_row_with_approx_note）
// ---------------------------------------------------------------------------

describe("renderReadme - 圖表列與 approxNote", () => {
  it("含 bridge 中文名、sceneFile 與括號 approxNote 說明", () => {
    const md = renderReadme({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n鄰里工具共享。",
      lastUpdated: "2026-07-10",
      diagrams: [BRIDGE_DIAGRAM],
    });
    expect(md).toContain("開場橋接圖");
    expect(md).toContain("diagrams/00-bridge.scene.json");
    expect(md).toContain("（無原生橋接圖型別，以 4 欄 flowchart 近似）");
  });

  it("無圖表時列出「（尚無圖表）」", () => {
    const md = renderReadme({ dossierRoot: ROOT, intentMd: "## 敘事", lastUpdated: "2026-07-10" });
    expect(md).toContain("（尚無圖表）");
  });
});

// ---------------------------------------------------------------------------
// FR-39 導讀段（改寫，golden 精確比對）
// ---------------------------------------------------------------------------

describe("renderReadme - FR-39 導讀段", () => {
  it("導讀段含產品定位句、建議閱讀順序、最後更新日（golden）", () => {
    const md = renderReadme({
      dossierRoot: ROOT,
      intentMd:
        "## 意圖概述\n\n我想做一個讓鄰居之間可以互相借用工具的應用程式。\n\n主要痛點是閒置工具。",
      lastUpdated: "2026-07-10",
      diagrams: [BRIDGE_DIAGRAM],
    });
    const expected =
      [
        "# 卷宗索引",
        "",
        "我想做一個讓鄰居之間可以互相借用工具的應用程式。",
        "",
        "建議閱讀順序：先讀 intent.md（想做什麼），再看 diagrams/（長什麼樣），最後讀 architecture.md（怎麼搭）。",
        "",
        "最後更新：2026-07-10",
        "",
        "## 文件",
        "",
        "- intent.md：✓ 存在",
        "- architecture.md：（尚未建立）",
        "",
        "## 圖表",
        "",
        "| 圖名 | 檔案 | 備註 |",
        "|---|---|---|",
        "| 開場橋接圖 | diagrams/00-bridge.scene.json | （無原生橋接圖型別，以 4 欄 flowchart 近似） |",
      ].join("\n") + "\n";
    expect(md).toBe(expected);
  });

  it("architecture.md 存在時 文件節標「✓ 存在」", () => {
    const md = renderReadme({
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n產品定位句。",
      architectureMd: "## 架構",
      lastUpdated: "2026-07-10",
    });
    expect(md).toContain("- architecture.md：✓ 存在");
  });

  it("intentMd 缺定位句時導讀段給白話佔位、不炸", () => {
    const md = renderReadme({ dossierRoot: ROOT, lastUpdated: "2026-07-10" });
    expect(md).toContain("# 卷宗索引");
    expect(md).toContain("最後更新：2026-07-10");
    expect(md).toContain("- intent.md：（尚未建立）");
  });

  it("只給空白 intentMd（無卡片/矛盾/限制）→ 文件節標「尚未建立」（審查 M1，判準與落盤層一致）", () => {
    const md = renderReadme({ dossierRoot: ROOT, intentMd: "   ", lastUpdated: "2026-07-10" });
    expect(md).toContain("- intent.md：（尚未建立）");
  });
});

// ---------------------------------------------------------------------------
// 決定性
// ---------------------------------------------------------------------------

describe("renderReadme - 決定性", () => {
  it("圖表列依 sceneFile 排序，同輸入必同輸出", () => {
    const plan = {
      dossierRoot: ROOT,
      intentMd: "## 意圖概述\n\n定位。",
      lastUpdated: "2026-07-10",
      diagrams: [
        { catalogId: "er", name: "ER 圖", sceneFile: "diagrams/02-er.scene.json", exports: { svg: "diagrams/02-er.svg" } },
        BRIDGE_DIAGRAM,
      ],
    };
    const first = renderReadme(plan);
    expect(first).toBe(renderReadme(plan));
    // 排序：00-bridge 在 02-er 之前
    expect(first.indexOf("00-bridge")).toBeLessThan(first.indexOf("02-er"));
  });
});
