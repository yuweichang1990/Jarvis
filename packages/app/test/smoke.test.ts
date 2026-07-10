import { describe, expect, it } from "vitest";
import { App } from "../src/App";

// Empty-but-green smoke test proving the Vitest + Vite + React toolchain is wired up.
// No render/DOM assertion yet (no jsdom dependency added until a component test needs one).
describe("packages/app scaffold", () => {
  it("exposes the App component as a function", () => {
    expect(typeof App).toBe("function");
  });
});
