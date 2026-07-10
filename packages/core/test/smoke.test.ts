import { describe, expect, it } from "vitest";

// Empty-but-green smoke test proving the Vitest runner is wired up for this package.
// Real unit tests for each module land alongside their owning task (router: T-09, etc).
describe("packages/core scaffold", () => {
  it("runs in a Node environment with no React dependency", () => {
    expect(1 + 1).toBe(2);
  });
});
