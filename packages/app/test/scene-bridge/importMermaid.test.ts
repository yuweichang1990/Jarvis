// T-17 importMermaid 的單元測試：Mermaid 轉入時補語意鍵與 frame 標記（純函式層）。
// 真轉換（parseMermaidToExcalidraw 需要真瀏覽器 DOM）由合約層與 e2e 收口；此處
// 用「照真件輸出形狀錄製」的 fixture 測本層自己的補鍵邏輯。
import { describe, it, expect } from "vitest";
import { tagImportedSkeletons } from "../../src/scene-bridge/importMermaid";
import { deepFreeze } from "./fixtures";

// mermaid-to-excalidraw 對 `flowchart TD; A[拍發票]-->B[入帳]` 一類輸入的輸出形狀
// （容器帶 label.text、箭頭帶 start.id／end.id）——與該套件 README 及型別宣告一致。
const mteSkeletons = () => [
  { id: "A", type: "rectangle", x: 0, y: 0, width: 120, height: 60, label: { text: "拍發票" } },
  { id: "B", type: "rectangle", x: 0, y: 150, width: 120, height: 60, label: { text: "入帳" } },
  { id: "A_B", type: "arrow", x: 60, y: 60, width: 0, height: 90, start: { id: "A" }, end: { id: "B" } },
];

describe("tagImportedSkeletons", () => {
  it("每個元素都補上 customData.jarvis 的語意鍵與 frameTag（catalogId）", () => {
    const tagged = tagImportedSkeletons(mteSkeletons(), "bridge");
    for (const el of tagged) {
      const meta = (el.customData as { jarvis: { semanticKey: string; frameTag: string } }).jarvis;
      expect(meta.frameTag).toBe("bridge");
      expect(meta.semanticKey.startsWith("bridge/")).toBe(true);
    }
  });

  it("【H1】id 重寫為語意鍵導出的正典 id，箭頭 start/end 指涉同步改指新 id", () => {
    const tagged = tagImportedSkeletons(mteSkeletons(), "bridge");
    const byKey = new Map(
      tagged.map((el) => [
        (el.customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey,
        el,
      ]),
    );
    expect(byKey.get("bridge/拍發票")?.id).toBe("sb__bridge/拍發票");
    expect(byKey.get("bridge/入帳")?.id).toBe("sb__bridge/入帳");
    const arrowEl = byKey.get("bridge/edge:A->B");
    expect(arrowEl?.id).toBe("sb__bridge/edge:A->B");
    expect((arrowEl?.start as { id: string }).id).toBe("sb__bridge/拍發票");
    expect((arrowEl?.end as { id: string }).id).toBe("sb__bridge/入帳");
  });

  it("帶文字的元素以 catalogId 加文字為鍵；箭頭以兩端 id 組 edge 鍵", () => {
    const tagged = tagImportedSkeletons(mteSkeletons(), "bridge");
    const keys = tagged.map(
      (el) => (el.customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey,
    );
    expect(keys).toContain("bridge/拍發票");
    expect(keys).toContain("bridge/入帳");
    expect(keys).toContain("bridge/edge:A->B");
  });

  it("同文字撞鍵時加序號去重（鍵必須唯一才能當 upsert 比對鍵）", () => {
    const dup = [
      { id: "A", type: "rectangle", x: 0, y: 0, width: 10, height: 10, label: { text: "同名" } },
      { id: "B", type: "rectangle", x: 0, y: 20, width: 10, height: 10, label: { text: "同名" } },
    ];
    const tagged = tagImportedSkeletons(dup, "er");
    const keys = tagged.map(
      (el) => (el.customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey,
    );
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe("er/同名");
    expect(keys[1]).toBe("er/同名#2");
  });

  it("加序號製造的鍵與真實標籤相撞時繼續遞增，絕不發出重複鍵", () => {
    // 對抗案例：標籤 A、A、A#2——舊實作會把第二個 A 去重成 A#2，與真實標籤 A#2 相撞。
    const dup = [
      { id: "A1", type: "rectangle", x: 0, y: 0, width: 10, height: 10, label: { text: "A" } },
      { id: "A2", type: "rectangle", x: 0, y: 20, width: 10, height: 10, label: { text: "A" } },
      { id: "A3", type: "rectangle", x: 0, y: 40, width: 10, height: 10, label: { text: "A#2" } },
    ];
    const tagged = tagImportedSkeletons(dup, "er");
    const keys = tagged.map(
      (el) => (el.customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey,
    );
    expect(new Set(keys).size).toBe(3);
    // 順序顛倒（A#2 先出現）也不得撞鍵，且同輸入永遠同輸出（決定性）。
    const reversed = [dup[2], dup[0], dup[1]];
    const taggedR = tagImportedSkeletons(reversed, "er");
    const keysR = taggedR.map(
      (el) => (el.customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey,
    );
    expect(new Set(keysR).size).toBe(3);
    expect(keysR).toEqual(
      tagImportedSkeletons(reversed, "er").map(
        (el) => (el.customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey,
      ),
    );
  });

  it("無文字也非箭頭的元素以型別加流水號為鍵（決定性）", () => {
    const bare = [{ id: "X", type: "ellipse", x: 0, y: 0, width: 10, height: 10 }];
    const t1 = tagImportedSkeletons(bare, "state");
    const t2 = tagImportedSkeletons(bare, "state");
    const key = (t: typeof t1) => (t[0].customData as { jarvis: { semanticKey: string } }).jarvis.semanticKey;
    expect(key(t1)).toBe(key(t2));
    expect(key(t1).startsWith("state/")).toBe(true);
  });

  it("既有 customData 欄位保留、不就地修改輸入", () => {
    const src = [{ id: "A", type: "rectangle", x: 0, y: 0, width: 10, height: 10, label: { text: "甲" }, customData: { keep: 1 } }];
    deepFreeze(src);
    const tagged = tagImportedSkeletons(src, "bridge");
    expect((tagged[0].customData as { keep: number }).keep).toBe(1);
    expect((src[0].customData as { jarvis?: unknown }).jarvis).toBeUndefined();
  });
});
