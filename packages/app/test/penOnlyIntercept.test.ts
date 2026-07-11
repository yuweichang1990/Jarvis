import { describe, expect, it } from "vitest";
import {
  decidePenOnlyEvent,
  type PenOnlyDecision,
  type PointerEventKind,
  type PointerSample,
} from "../src/spike/penOnlyIntercept";

// Decision table for approach (b) of the T-05 pen-only spike: the host intercepts, in the
// capture phase, any non-pen "ink" pointer event and lets multi-finger gestures through.
// decidePenOnlyEvent is the pure policy behind that host adapter; every device-facing behaviour
// (palm rejection, two-finger pan/zoom, pen drawing) is decided here so it can be unit-tested off
// the device. The matrix crosses pointerType x eventType x active-touch-count, per the T-05 card.

const INK_EVENTS: PointerEventKind[] = ["pointerdown", "pointermove", "pointerup"];

describe("decidePenOnlyEvent", () => {
  describe("interception disabled (penOnly off, e.g. approach (a) is active)", () => {
    // When the host interceptor is off the decision is always pass: approach (a) relies on
    // Excalidraw's built-in penMode, so the host must not also swallow events (mutual exclusion).
    const samples: PointerSample[] = [
      { pointerType: "pen", eventType: "pointerdown", activeTouchCount: 0 },
      { pointerType: "touch", eventType: "pointerdown", activeTouchCount: 1 },
      { pointerType: "touch", eventType: "pointermove", activeTouchCount: 2 },
      { pointerType: "mouse", eventType: "pointerdown", activeTouchCount: 0 },
      { pointerType: "", eventType: "pointerdown", activeTouchCount: 1 },
    ];
    it.each(samples)(
      "passes %o unchanged when penOnly is disabled",
      (sample) => {
        expect(decidePenOnlyEvent(sample, false)).toBe<PenOnlyDecision>("pass");
      },
    );
  });

  describe("pen always draws", () => {
    it.each(INK_EVENTS)("passes a pen %s regardless of touch count", (eventType) => {
      expect(
        decidePenOnlyEvent({ pointerType: "pen", eventType, activeTouchCount: 0 }, true),
      ).toBe("pass");
    });

    it("passes a pen event even while fingers rest on the glass (palm present)", () => {
      // Pen count is tracked separately from touch count; a resting palm (touch) must never
      // promote the pen event to a gesture nor block it.
      expect(
        decidePenOnlyEvent(
          { pointerType: "pen", eventType: "pointerdown", activeTouchCount: 2 },
          true,
        ),
      ).toBe("pass");
    });
  });

  describe("single finger / palm is blocked (palm rejection)", () => {
    it.each(INK_EVENTS)(
      "blocks a single touch %s (activeTouchCount 1)",
      (eventType) => {
        expect(
          decidePenOnlyEvent({ pointerType: "touch", eventType, activeTouchCount: 1 }, true),
        ).toBe("block");
      },
    );

    it("blocks a degenerate touch with activeTouchCount 0", () => {
      expect(
        decidePenOnlyEvent(
          { pointerType: "touch", eventType: "pointerdown", activeTouchCount: 0 },
          true,
        ),
      ).toBe("block");
    });

    it.each(["", "unknown", "kinect"])(
      "treats unknown pointerType %o as finger-like and blocks a single touch",
      (pointerType) => {
        expect(
          decidePenOnlyEvent(
            { pointerType, eventType: "pointerdown", activeTouchCount: 1 },
            true,
          ),
        ).toBe("block");
      },
    );
  });

  describe("multi-finger gestures pass (pan / zoom)", () => {
    it.each(INK_EVENTS)(
      "passes a touch %s once a second finger is down (activeTouchCount 2)",
      (eventType) => {
        expect(
          decidePenOnlyEvent({ pointerType: "touch", eventType, activeTouchCount: 2 }, true),
        ).toBe("pass");
      },
    );

    it("passes a three-finger touch (activeTouchCount 3)", () => {
      expect(
        decidePenOnlyEvent(
          { pointerType: "touch", eventType: "pointermove", activeTouchCount: 3 },
          true,
        ),
      ).toBe("pass");
    });

    it.each(["", "unknown"])(
      "passes an unknown-pointerType %o event when two are down",
      (pointerType) => {
        expect(
          decidePenOnlyEvent(
            { pointerType, eventType: "pointermove", activeTouchCount: 2 },
            true,
          ),
        ).toBe("pass");
      },
    );
  });

  describe("mouse passes (desktop dev convenience, documented in spike-notes)", () => {
    it.each(INK_EVENTS)("passes a mouse %s", (eventType) => {
      expect(
        decidePenOnlyEvent({ pointerType: "mouse", eventType, activeTouchCount: 0 }, true),
      ).toBe("pass");
    });
  });

  describe("pointercancel always passes (never strand Excalidraw's pointer bookkeeping)", () => {
    it.each(["pen", "touch", "mouse", ""])(
      "passes a %o pointercancel even for a single touch",
      (pointerType) => {
        expect(
          decidePenOnlyEvent(
            { pointerType, eventType: "pointercancel", activeTouchCount: 1 },
            true,
          ),
        ).toBe("pass");
      },
    );
  });

  describe("decision is stable across a single-touch pointer lifecycle", () => {
    // A resting palm produces down -> move -> up all with activeTouchCount 1; all three must be
    // blocked identically so Excalidraw never sees half a stroke.
    it("blocks every ink phase of one resting finger", () => {
      const decisions = INK_EVENTS.map((eventType) =>
        decidePenOnlyEvent({ pointerType: "touch", eventType, activeTouchCount: 1 }, true),
      );
      expect(decisions).toEqual<PenOnlyDecision[]>(["block", "block", "block"]);
    });
  });
});
