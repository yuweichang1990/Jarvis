// T-17 diffScene 的單元測試：兩份 SceneDigest 的純函式差集（04-data §3.4 SceneDelta）。
import { describe, it, expect } from "vitest";
import { diffScene } from "../../src/scene-bridge/diffScene";
import type { SceneDigest } from "../../src/scene-bridge/types";
import { deepFreeze } from "./fixtures";

function digest(partial: Partial<SceneDigest>): SceneDigest {
  return {
    nodes: [],
    edges: [],
    groups: [],
    meta: { elementCount: 0, truncated: false },
    ...partial,
  };
}

describe("diffScene", () => {
  it("完全相同的兩份摘要 → 空差集", () => {
    const d = digest({
      nodes: [{ id: "a", shape: "rectangle", text: "甲" }],
      edges: [{ from: "a", to: "b" }],
    });
    const delta = diffScene(d, d);
    expect(delta).toEqual({
      addedNodes: [],
      removedNodeIds: [],
      textChanges: [],
      addedEdges: [],
      removedEdges: [],
    });
  });

  it("人加了節點與連線、刪了節點、改了文字，全部反映在差集", () => {
    const prev = digest({
      nodes: [
        { id: "a", shape: "rectangle", text: "記帳" },
        { id: "b", shape: "rectangle", text: "會被刪" },
      ],
      edges: [{ from: "a", to: "b" }],
    });
    const curr = digest({
      nodes: [
        { id: "a", shape: "rectangle", text: "三秒記帳" },
        { id: "c", shape: "ellipse", text: "小孩臨時要錢" },
      ],
      edges: [{ from: "a", to: "c", label: "黏上去的線" }],
    });
    const delta = diffScene(prev, curr);
    expect(delta.addedNodes).toEqual([{ id: "c", shape: "ellipse", text: "小孩臨時要錢" }]);
    expect(delta.removedNodeIds).toEqual(["b"]);
    expect(delta.textChanges).toEqual([{ id: "a", before: "記帳", after: "三秒記帳" }]);
    expect(delta.addedEdges).toEqual([{ from: "a", to: "c", label: "黏上去的線" }]);
    expect(delta.removedEdges).toEqual([{ from: "a", to: "b" }]);
  });

  it("文字從無到有與從有到無都算 textChange（before／after 用空字串表達）", () => {
    const prev = digest({ nodes: [{ id: "a", shape: "text" }, { id: "b", shape: "text", text: "舊" }] });
    const curr = digest({ nodes: [{ id: "a", shape: "text", text: "新" }, { id: "b", shape: "text" }] });
    const delta = diffScene(prev, curr);
    expect(delta.textChanges).toEqual([
      { id: "a", before: "", after: "新" },
      { id: "b", before: "舊", after: "" },
    ]);
  });

  it("同 from/to 但 label 改變 → 視為移除舊線、新增新線", () => {
    const prev = digest({ edges: [{ from: "a", to: "b", label: "舊標" }] });
    const curr = digest({ edges: [{ from: "a", to: "b", label: "新標" }] });
    const delta = diffScene(prev, curr);
    expect(delta.removedEdges).toEqual([{ from: "a", to: "b", label: "舊標" }]);
    expect(delta.addedEdges).toEqual([{ from: "a", to: "b", label: "新標" }]);
  });

  it("純函式：不就地修改兩份輸入", () => {
    const prev = deepFreeze(digest({ nodes: [{ id: "a", shape: "rectangle" }] }));
    const curr = deepFreeze(digest({ nodes: [{ id: "b", shape: "rectangle" }] }));
    expect(() => diffScene(prev, curr)).not.toThrow();
  });
});
