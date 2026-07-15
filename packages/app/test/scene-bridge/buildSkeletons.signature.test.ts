// F4 誕生時上妝：buildExcalidrawSkeletons 在「元素誕生」時給節點上簽名色，
// applySkeleton 兩軌只在新元素誕生時上妝、既存元素永不回頭改樣式（人改過的存活）。
// TDD 先紅後綠；決策 docs/decisions/2026-07-15-entity-registry.md。
import "./domStub";
import { describe, it, expect, beforeAll } from "vitest";
import { buildExcalidrawSkeletons } from "../../src/scene-bridge/buildSkeletons";
import { applySkeletonToElements } from "../../src/scene-bridge/applySkeleton";
import { CATEGORY_PALETTE, colorOf, entityKeyOf } from "../../src/scene-bridge/entitySignature";
import type { ConvertFn, ExcalidrawElementLike, SkeletonElement } from "../../src/scene-bridge/types";
import { canonicalAiRect, canonicalId, deepFreeze } from "./fixtures";

// 純直通轉換器（本檔只驗簽名，不驗 Excalidraw 綁定保真——那由 applySkeleton.test.ts 顧）：
// 把 buildExcalidrawSkeletons 的骨架記錄原樣當成元素回傳，簽名欄位（strokeColor）照留。
const passthroughConvert: ConvertFn = (recs) =>
  recs.map((r) => ({ ...r })) as unknown as ExcalidrawElementLike[];

describe("buildExcalidrawSkeletons — 誕生時給節點上簽名色", () => {
  it("節點帶 strokeColor，且是該 entityKey 的決定性簽名色", () => {
    const built = buildExcalidrawSkeletons([
      { semanticKey: "bridge/使用者", type: "rectangle", label: "使用者" },
    ]);
    expect(built[0].strokeColor).toBe(colorOf(entityKeyOf("bridge/使用者")));
    expect(CATEGORY_PALETTE).toContain(built[0].strokeColor);
  });

  it("跨圖同節點名 → 同簽名色（09-2 跨圖視覺身分，誕生於不同圖也同裝）", () => {
    const inBridge = buildExcalidrawSkeletons([{ semanticKey: "bridge/媒合服務", type: "rectangle", label: "媒合服務" }]);
    const inArch = buildExcalidrawSkeletons([{ semanticKey: "high-level-arch/媒合服務", type: "rectangle", label: "媒合服務" }]);
    expect(inBridge[0].strokeColor).toBe(inArch[0].strokeColor);
  });

  it("只給元件（節點）上色：箭頭與 frame 不上簽名色", () => {
    const skeletons: SkeletonElement[] = [
      { semanticKey: "bridge/A", type: "rectangle", label: "A" },
      { semanticKey: "bridge/B", type: "rectangle", label: "B" },
      { semanticKey: "bridge/群組", type: "frame", label: "群組" },
      {
        semanticKey: "bridge/edge:A->B",
        type: "arrow",
        start: { semanticKey: "bridge/A" },
        end: { semanticKey: "bridge/B" },
      },
    ];
    const built = buildExcalidrawSkeletons(skeletons);
    const byType = (t: string) => built.filter((b) => b.type === t);
    for (const node of byType("rectangle")) expect(node.strokeColor).toBeDefined();
    for (const arrowEl of byType("arrow")) expect(arrowEl.strokeColor).toBeUndefined();
    for (const frameEl of byType("frame")) expect(frameEl.strokeColor).toBeUndefined();
  });

  it("純函式：不就地修改輸入", () => {
    const sk = deepFreeze([{ semanticKey: "bridge/使用者", type: "rectangle", label: "使用者" }]) as SkeletonElement[];
    expect(() => buildExcalidrawSkeletons(sk)).not.toThrow();
  });

  // 回歸（審查 MEDIUM）：上妝是裝飾、best-effort——推不出 entityKey 的節點名（schema 只
  // 要求 minLength 1、無 pattern，故「bridge/」「bridge/　　」全形空白都放行）不得炸整批畫圖。
  it("節點名推不出 entityKey（空節點名）時不上色、也不丟錯，其餘節點照常上色", () => {
    const skeletons: SkeletonElement[] = [
      { semanticKey: "bridge/", type: "rectangle", label: "無名" }, // 斜線後為空
      { semanticKey: "bridge/　　", type: "rectangle", label: "全形空白" }, // NFKC+trim 後為空
      { semanticKey: "bridge/使用者", type: "rectangle", label: "有名" },
    ];
    let built: Record<string, unknown>[] = [];
    expect(() => {
      built = buildExcalidrawSkeletons(skeletons);
    }).not.toThrow();
    // 推不出鍵的兩個節點：畫得出來、但沒有 strokeColor（保底＝不上色，非報錯）
    expect(built[0].strokeColor).toBeUndefined();
    expect(built[1].strokeColor).toBeUndefined();
    // 正常節點照常上到它的決定性簽名色
    expect(built[2].strokeColor).toBe(colorOf(entityKeyOf("bridge/使用者")));
    // 整批三個節點一個都沒少
    expect(built.filter((b) => b.type === "rectangle")).toHaveLength(3);
  });
});

describe("誕生上色經真實 Excalidraw 轉換器後，簽名色真的落到元素上（先驗證再宣稱）", () => {
  let convert: ConvertFn;
  beforeAll(async () => {
    const m = await import("@excalidraw/excalidraw");
    convert = m.convertToExcalidrawElements as unknown as ConvertFn;
  });

  it("真轉換器產出的節點元素帶簽名 strokeColor（不是只留在骨架記錄）", () => {
    const built = buildExcalidrawSkeletons([{ semanticKey: "bridge/使用者", type: "rectangle", label: "使用者" }]);
    const elements = convert(built, { regenerateIds: false });
    const node = elements.find((el) => el.id === canonicalId("bridge/使用者"));
    expect(node).toBeDefined();
    expect(node!.strokeColor).toBe(colorOf(entityKeyOf("bridge/使用者")));
  });
});

describe("applySkeleton 兩軌 — 只在誕生時上妝，既存元素樣式不回頭改（人改過的存活）", () => {
  const K_KEPT = "bridge/使用者";
  const K_NEW = "bridge/媒合服務";

  it("update 軌：同鍵既存元素（人改過 strokeColor）就地改字時，樣式原封不動", () => {
    const humanColor = "#ffabcd"; // 假設人手動改成這個顏色（不在簽名色盤內）
    const existing = [canonicalAiRect(K_KEPT, { strokeColor: humanColor, text: "舊字" })];
    const skeletons: SkeletonElement[] = [{ semanticKey: K_KEPT, type: "rectangle", label: "新字" }];

    const next = applySkeletonToElements(existing, skeletons, "update", passthroughConvert);
    const kept = next.find((el) => el.id === canonicalId(K_KEPT));
    expect(kept).toBeDefined();
    // 誕生時上妝、既存永不回頭改：人改過的顏色天然存活，簽名不覆蓋它。
    expect(kept!.strokeColor).toBe(humanColor);
  });

  it("update 軌：新鍵元素誕生時上簽名色；既存元素同時保持原樣式", () => {
    const humanColor = "#ffabcd";
    const existing = [canonicalAiRect(K_KEPT, { strokeColor: humanColor })];
    const skeletons: SkeletonElement[] = [
      { semanticKey: K_KEPT, type: "rectangle", label: "維持" },
      { semanticKey: K_NEW, type: "rectangle", label: "新登場" },
    ];

    const next = applySkeletonToElements(existing, skeletons, "update", passthroughConvert);
    const kept = next.find((el) => el.id === canonicalId(K_KEPT));
    const born = next.find((el) => el.id === canonicalId(K_NEW));
    expect(kept!.strokeColor).toBe(humanColor); // 既存不動
    expect(born!.strokeColor).toBe(colorOf(entityKeyOf(K_NEW))); // 新生上妝
  });

  it("draft 軌：整批新元素都在誕生時上簽名色", () => {
    const next = applySkeletonToElements(
      [],
      [{ semanticKey: K_NEW, type: "rectangle", label: "媒合服務" }],
      "draft",
      passthroughConvert,
    );
    const born = next.find((el) => el.id === canonicalId(K_NEW));
    expect(born!.strokeColor).toBe(colorOf(entityKeyOf(K_NEW)));
  });
});
