// canonicalizeScene Vitest 案例——場景 JSON 規範化序列化（04-data §5，FR-24）。
// 四條規則：鍵排序、固定縮排（兩空格＋結尾換行）、剝離揮發欄位（移除 updated、
// versionNonce 歸一常數）、過濾軟刪除（isDeleted=true 剔除）。核心驗收：同一場景在
// 揮發欄位變動後重存，輸出位元完全相同（「同景重存 diff 為零」）。
import { describe, expect, it } from "vitest";
import { canonicalizeScene, CANONICAL_VERSION_NONCE } from "../../src/dossier";

function sampleScene() {
  return {
    type: "excalidraw",
    version: 2,
    source: "jarvis",
    elements: [
      {
        id: "el-1",
        type: "rectangle",
        text: "拍發票自動記帳",
        x: 100,
        y: 200,
        versionNonce: 123456,
        updated: 1720000000000,
        isDeleted: false,
      },
      {
        id: "el-2",
        type: "arrow",
        startBinding: { elementId: "el-1" },
        versionNonce: 999,
        updated: 1720000000001,
        isDeleted: false,
      },
    ],
    appState: { viewBackgroundColor: "#ffffff" },
  };
}

describe("canonicalizeScene - 四條規則", () => {
  it("鍵按字母序輸出，元素陣列維持場景順序", () => {
    const out = canonicalizeScene(sampleScene());
    const parsed = JSON.parse(out);
    // 頂層鍵字母序
    expect(Object.keys(parsed)).toEqual([...Object.keys(parsed)].sort());
    // 元素順序保留（el-1 在 el-2 之前）
    expect(parsed.elements.map((e: { id: string }) => e.id)).toEqual(["el-1", "el-2"]);
    // 元素內鍵也字母序
    expect(Object.keys(parsed.elements[0])).toEqual([...Object.keys(parsed.elements[0])].sort());
  });

  it("兩空格縮排，結尾換行", () => {
    const out = canonicalizeScene(sampleScene());
    expect(out.endsWith("\n")).toBe(true);
    expect(out).toContain('\n  "appState"'); // 頂層屬性兩空格縮排
  });

  it("剝離 updated、versionNonce 歸一為固定常數", () => {
    const parsed = JSON.parse(canonicalizeScene(sampleScene()));
    for (const el of parsed.elements) {
      expect("updated" in el).toBe(false);
      expect(el.versionNonce).toBe(CANONICAL_VERSION_NONCE);
    }
  });

  it("過濾 isDeleted=true 的殭屍元素", () => {
    const scene = sampleScene();
    scene.elements.push({
      id: "zombie",
      type: "rectangle",
      text: "已刪",
      x: 0,
      y: 0,
      versionNonce: 1,
      updated: 1,
      isDeleted: true,
    });
    const parsed = JSON.parse(canonicalizeScene(scene));
    expect(parsed.elements.map((e: { id: string }) => e.id)).toEqual(["el-1", "el-2"]);
  });
});

describe("canonicalizeScene - 同景重存 diff 為零（FR-24）", () => {
  it("揮發欄位（updated/versionNonce）與鍵順序變動後，重存輸出位元相同", () => {
    const first = canonicalizeScene(sampleScene());

    // 模擬 Excalidraw 動一下：揮發欄位整批變、鍵順序被打亂、加一個軟刪除殭屍元素
    const mutated = {
      appState: { viewBackgroundColor: "#ffffff" },
      elements: [
        {
          updated: 1720999999999,
          isDeleted: false,
          text: "拍發票自動記帳",
          type: "rectangle",
          y: 200,
          x: 100,
          id: "el-1",
          versionNonce: 555555,
        },
        {
          id: "el-2",
          isDeleted: false,
          updated: 1720999999998,
          type: "arrow",
          versionNonce: 111,
          startBinding: { elementId: "el-1" },
        },
        { id: "zombie", type: "text", text: "殭屍", isDeleted: true, versionNonce: 7, updated: 7 },
      ],
      source: "jarvis",
      version: 2,
      type: "excalidraw",
    };

    expect(canonicalizeScene(mutated)).toBe(first);
  });

  it("不修改傳入的場景物件（不可變性）", () => {
    const scene = sampleScene();
    const snapshot = structuredClone(scene);
    canonicalizeScene(scene);
    expect(scene).toEqual(snapshot);
  });
});
