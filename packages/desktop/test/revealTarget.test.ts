import { describe, expect, it } from "vitest";
import { resolveRevealTarget } from "../src/revealTarget";
import { PathEscapeError } from "../src/pathGuard";

describe("revealTarget：檔案總管目標解析（接縫對齊 X-04）", () => {
  const root = "C:/Users/x/Documents/jarvis";

  it("空字串／未給 → 開卷宗根本身", () => {
    expect(resolveRevealTarget(root, "")).toBe(root);
    expect(resolveRevealTarget(root, "   ")).toBe(root);
    expect(resolveRevealTarget(root, undefined)).toBe(root);
  });

  it("卷宗根相對路徑（X-04 的形狀）→ 解析到根內", () => {
    expect(resolveRevealTarget(root, "dossiers/demo")).toBe(`${root}/dossiers/demo`);
  });

  it("紅案例：逃逸寫法一律拒絕", () => {
    expect(() => resolveRevealTarget(root, "../..")).toThrow(PathEscapeError);
    expect(() => resolveRevealTarget(root, "C:/Windows")).toThrow(PathEscapeError);
  });
});
