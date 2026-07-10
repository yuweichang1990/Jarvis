import { describe, expect, it } from "vitest";

// Empty-but-green smoke test. Real native-shell checks (Capacitor sync, plugin config) come with
// T-05 once an ios project exists (see capacitor.config.ts for the current Windows limitation).
describe("packages/shell scaffold", () => {
  it("has a placeholder test wired to Vitest", () => {
    expect(1 + 1).toBe(2);
  });
});
