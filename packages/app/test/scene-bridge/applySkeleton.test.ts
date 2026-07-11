// T-17 applySkeleton 兩軌機制的單元測試（TDD 先紅後綠）。
// 權威定義：spec/09 ADR-12「場景套用機制分兩軌」段；驗收對照 06-tasks T-17 卡。
// 轉換器用真件（convertToExcalidrawElements，經 domStub 在 node 環境載入）。
// 場上 AI 元素的 fixture 一律用正典 id（canonicalAiRect）：所有權判準是
// 「customData.jarvis 標記＋id 等於語意鍵導出的正典 id」兩者都成立（審查 H1）。
import "./domStub";
import { describe, it, expect, beforeAll } from "vitest";
import { rect, boundText, arrow, aiMeta, canonicalId, canonicalAiRect, deepFreeze } from "./fixtures";
import type { ConvertFn, SkeletonElement } from "../../src/scene-bridge/types";
import { applySkeletonToElements } from "../../src/scene-bridge/applySkeleton";
import { SceneApplyError } from "../../src/scene-bridge/errors";
import { semanticKeyOf, isAiElement } from "../../src/scene-bridge/aiMeta";

let convert: ConvertFn;
beforeAll(async () => {
  const m = await import("@excalidraw/excalidraw");
  convert = m.convertToExcalidrawElements as unknown as ConvertFn;
});

const K_MAIN = "bridge/拍發票自動記帳";
const K_GONE = "bridge/待移除節點";

const draftSkeletons: SkeletonElement[] = [
  { semanticKey: "bridge/拍發票自動記帳", type: "rectangle", label: "拍發票自動記帳" },
  { semanticKey: "bridge/全家共用一本帳", type: "rectangle", label: "全家共用一本帳" },
  {
    semanticKey: "bridge/edge:拍發票自動記帳->全家共用一本帳",
    type: "arrow",
    start: { semanticKey: "bridge/拍發票自動記帳" },
    end: { semanticKey: "bridge/全家共用一本帳" },
  },
];

describe("applySkeletonToElements — draft（首版直畫）", () => {
  it("空場景直畫：全部元素帶 AI 標記與同一 frameTag，容器有綁定文字", () => {
    const next = applySkeletonToElements([], draftSkeletons, "draft", convert);
    const tagged = next.filter(isAiElement);
    expect(tagged.length).toBeGreaterThanOrEqual(3);
    for (const el of tagged) {
      const meta = (el.customData as { jarvis: { frameTag: string } }).jarvis;
      expect(meta.frameTag).toBe("bridge");
    }
    const container = next.find((el) => semanticKeyOf(el) === K_MAIN);
    expect(container).toBeDefined();
    expect(container!.id).toBe(canonicalId(K_MAIN)); // 上畫元素的 id 就是正典 id
    const textChild = next.find((el) => el.containerId === container!.id);
    expect(textChild?.text).toBe("拍發票自動記帳");
    const arrowEl = next.find((el) => el.type === "arrow");
    expect(arrowEl?.startBinding).toBeTruthy();
    expect(arrowEl?.endBinding).toBeTruthy();
  });

  it("不就地修改輸入（不可變原則）", () => {
    const existing = deepFreeze([rect("h1")]);
    const sk = deepFreeze(structuredClone(draftSkeletons));
    expect(() => applySkeletonToElements(existing, sk as SkeletonElement[], "draft", convert)).not.toThrow();
  });
});

describe("applySkeletonToElements — replace（軌一：同輪整批替換，e2e 第 18 條）", () => {
  it("重畫不疊影：同 frameTag 舊 AI 元素（含綁定文字子元素）整批清除，人畫元素一根不動", () => {
    const humanRect = rect("h1", { x: 500, y: 500 });
    const oldAi = canonicalAiRect(K_MAIN);
    const oldAiText = boundText("old-1-t", oldAi.id, "拍發票自動記帳");
    const otherAi = canonicalAiRect("c4-context/使用者");
    const existing = [humanRect, oldAi, oldAiText, otherAi];

    const next = applySkeletonToElements(existing, draftSkeletons, "replace", convert);

    // 舊的 bridge 標記元素全數換新（綁定文字子元素也不殘留）
    expect(next.find((el) => el.id === "old-1-t")).toBeUndefined();
    // 人畫元素與其他圖的 AI 元素原封不動（同一參考）
    expect(next).toContain(humanRect);
    expect(next).toContain(otherAi);
    // 新元素上場且不疊影：同語意鍵只出現一次
    const keys = next.map((el) => semanticKeyOf(el)).filter((k): k is string => Boolean(k));
    const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(dup).toEqual([]);
    expect(keys).toContain(K_MAIN);
  });

  it("重複 replace 兩次結果元素數相同（冪等的不疊影保證）", () => {
    const humanRect = rect("h1");
    const once = applySkeletonToElements([humanRect], draftSkeletons, "replace", convert);
    const twice = applySkeletonToElements(once, draftSkeletons, "replace", convert);
    expect(twice.length).toBe(once.length);
    expect(twice).toContain(humanRect);
  });

  it("【H1】人複製的 AI 元素（標記在、id 非正典）視為人畫：replace 重畫後存活", () => {
    const original = canonicalAiRect(K_MAIN);
    // Excalidraw 複製會重生 id、深拷貝 customData——標記殘留但 id 不再是正典 id
    const humanCopy = { ...structuredClone(original), id: "copy-1" };
    const next = applySkeletonToElements([original, humanCopy], draftSkeletons, "replace", convert);
    expect(next.find((el) => el.id === "copy-1")).toBeDefined(); // 複製品存活
    expect(next.find((el) => el.id === canonicalId(K_MAIN))).toBeDefined(); // 正典元素重上
  });

  it("【L2】人拉在 AI 元素上的連線：replace 後因正典 id 不變，綁定仍有效", () => {
    const original = canonicalAiRect(K_MAIN);
    const humanBox = rect("h1", { x: 700, y: 10 });
    const humanArrow = arrow("h-arrow", "h1", original.id);
    const next = applySkeletonToElements([original, humanBox, humanArrow], draftSkeletons, "replace", convert);
    expect(next).toContain(humanArrow); // 連線本體存活（同一參考）
    const boundTargetId = (humanArrow.endBinding as { elementId: string }).elementId;
    expect(next.some((el) => el.id === boundTargetId)).toBe(true); // 綁定目標 id 仍在場上
  });
});

describe("applySkeletonToElements — update（軌二：跨輪語意鍵 upsert，FR-10）", () => {
  function sceneWithMovedAiBox() {
    // 人把 AI 畫的框搬到 (300, 200) 並改了大小；另有人畫的框與人拉的連線（黏到 AI 框上）
    const aiBox = canonicalAiRect(K_MAIN, { x: 300, y: 200, width: 240, height: 90 });
    const aiBoxText = boundText("ai-1-t", aiBox.id, "拍發票自動記帳");
    const aiGone = canonicalAiRect(K_GONE);
    const humanBox = rect("h1", { x: 700, y: 10 });
    const humanArrow = arrow("h-arrow", "h1", aiBox.id); // 人拉到 AI 框上的連線
    return { aiBox, aiBoxText, aiGone, humanBox, humanArrow, all: [aiBox, aiBoxText, aiGone, humanBox, humanArrow] };
  }

  const updateDraft: SkeletonElement[] = [
    { semanticKey: K_MAIN, type: "rectangle", label: "三秒拍發票記帳" }, // 同鍵改內容
    { semanticKey: "bridge/新節點", type: "rectangle", label: "新節點" }, // 新鍵
    // K_GONE 不再出現 → 對應 AI 元素應移除
  ];

  it("同鍵就地改內容：位置尺寸與 id 不變，文字更新", () => {
    const s = sceneWithMovedAiBox();
    const next = applySkeletonToElements(s.all, updateDraft, "update", convert);
    const kept = next.find((el) => el.id === s.aiBox.id);
    expect(kept).toBeDefined();
    expect(kept!.x).toBe(300);
    expect(kept!.y).toBe(200);
    expect(kept!.width).toBe(240);
    expect(kept!.height).toBe(90);
    const keptText = next.find((el) => el.containerId === s.aiBox.id);
    expect(keptText?.text).toBe("三秒拍發票記帳");
  });

  it("草稿中消失的鍵其 AI 元素移除；新鍵元素加入", () => {
    const s = sceneWithMovedAiBox();
    const next = applySkeletonToElements(s.all, updateDraft, "update", convert);
    expect(next.find((el) => el.id === s.aiGone.id)).toBeUndefined();
    expect(next.find((el) => semanticKeyOf(el) === "bridge/新節點")).toBeDefined();
  });

  it("人畫元素及其綁定在更新後存活（FR-10）", () => {
    const s = sceneWithMovedAiBox();
    const next = applySkeletonToElements(s.all, updateDraft, "update", convert);
    expect(next).toContain(s.humanBox);
    expect(next).toContain(s.humanArrow);
    // 人拉的連線黏的 AI 框 id 沒變，綁定仍有效
    expect(next.some((el) => el.id === (s.humanArrow.endBinding as { elementId: string }).elementId)).toBe(true);
  });

  it("【H1】人複製的 AI 元素不被 upsert：只有正典 id 的那個被改內容，複製品原樣", () => {
    const s = sceneWithMovedAiBox();
    const humanCopy = { ...structuredClone(s.aiBox), id: "copy-1", x: 900 };
    const humanCopyText = boundText("copy-1-t", "copy-1", "拍發票自動記帳");
    const next = applySkeletonToElements(
      [...s.all, humanCopy, humanCopyText],
      updateDraft,
      "update",
      convert,
    );
    // 正典元素的文字被更新
    expect(next.find((el) => el.containerId === s.aiBox.id)?.text).toBe("三秒拍發票記帳");
    // 複製品與其文字原樣存活（同一參考、文字不動）
    expect(next).toContain(humanCopy);
    expect(next.find((el) => el.id === "copy-1-t")?.text).toBe("拍發票自動記帳");
  });

  it("【H1】複製品的鍵不在草稿中也不會被「消失鍵移除」掃到（不是追蹤對象）", () => {
    const s = sceneWithMovedAiBox();
    const copyOfGone = { ...structuredClone(s.aiGone), id: "copy-gone" };
    const next = applySkeletonToElements([...s.all, copyOfGone], updateDraft, "update", convert);
    expect(next.find((el) => el.id === s.aiGone.id)).toBeUndefined(); // 正典的被移除
    expect(next).toContain(copyOfGone); // 複製品存活
  });

  it("【M2】保留的 AI 箭頭若綁定目標同批被移除：懸空箭頭一併移除（不留斷線）", () => {
    const a = canonicalAiRect(K_MAIN, { x: 0, y: 0 });
    const b = canonicalAiRect(K_GONE, { x: 300, y: 0 });
    const aiArrowKey = "bridge/edge:拍發票自動記帳->待移除節點";
    const aiArrow = arrow(canonicalId(aiArrowKey), a.id, b.id, { customData: aiMeta(aiArrowKey) });
    const keepDraft: SkeletonElement[] = [
      { semanticKey: K_MAIN, type: "rectangle", label: "拍發票自動記帳" },
      { semanticKey: aiArrowKey, type: "arrow", start: { semanticKey: K_MAIN }, end: { semanticKey: K_GONE } },
      // K_GONE 消失 → b 移除 → aiArrow 綁定懸空 → 也該移除
    ];
    const next = applySkeletonToElements([a, b, aiArrow], keepDraft, "update", convert);
    expect(next.find((el) => el.id === b.id)).toBeUndefined();
    expect(next.find((el) => el.id === aiArrow.id)).toBeUndefined();
    expect(next.find((el) => el.id === a.id)).toBeDefined();
  });

  it("不就地修改輸入", () => {
    const s = sceneWithMovedAiBox();
    deepFreeze(s.all);
    expect(() => applySkeletonToElements(s.all, updateDraft, "update", convert)).not.toThrow();
  });
});

describe("applySkeletonToElements — fail-closed", () => {
  it("skeleton 缺 semanticKey 丟 SceneApplyError", () => {
    const bad = [{ type: "rectangle", label: "x" }] as unknown as SkeletonElement[];
    expect(() => applySkeletonToElements([], bad, "draft", convert)).toThrow(SceneApplyError);
  });

  it("同一批草稿混用不同 catalogId 前綴丟 SceneApplyError（一張圖一批）", () => {
    const mixed: SkeletonElement[] = [
      { semanticKey: "bridge/甲", type: "rectangle", label: "甲" },
      { semanticKey: "c4-context/乙", type: "rectangle", label: "乙" },
    ];
    expect(() => applySkeletonToElements([], mixed, "draft", convert)).toThrow(SceneApplyError);
  });

  it("語意鍵缺 catalogId 前綴（無斜線）丟 SceneApplyError", () => {
    const bad: SkeletonElement[] = [{ semanticKey: "沒有前綴", type: "rectangle" }];
    expect(() => applySkeletonToElements([], bad, "draft", convert)).toThrow(SceneApplyError);
  });

  it("【H2】同一批草稿內語意鍵重複丟 SceneApplyError（鍵必須唯一才能當比對鍵）", () => {
    const dup: SkeletonElement[] = [
      { semanticKey: "bridge/甲", type: "rectangle", label: "甲" },
      { semanticKey: "bridge/甲", type: "rectangle", label: "甲二" },
    ];
    expect(() => applySkeletonToElements([], dup, "draft", convert)).toThrow(SceneApplyError);
  });

  it("【L1】frameKey 指涉的 frame 不在批內丟 SceneApplyError（與箭頭指涉一致）", () => {
    const bad: SkeletonElement[] = [
      { semanticKey: "bridge/甲", type: "rectangle", label: "甲", frameKey: "bridge/不存在的框" },
    ];
    expect(() => applySkeletonToElements([], bad, "draft", convert)).toThrow(SceneApplyError);
  });

  it("轉換器丟例外時原樣傳出，不留半張圖（呼叫端接住走保底鏈）", () => {
    const boom: ConvertFn = () => {
      throw new Error("converter exploded");
    };
    const humanRect = rect("h1");
    expect(() => applySkeletonToElements([humanRect], draftSkeletons, "draft", boom)).toThrow(
      "converter exploded",
    );
  });
});
