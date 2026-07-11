// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  attachPenOnlyInterceptor,
  type PenOnlyInterceptorHandle,
} from "../src/spike/penOnlyHostInterceptor";

// H1: automated coverage for the DOM glue of approach (b). The pass/block *policy* is exhaustively
// covered in penOnlyIntercept.test.ts; this file asserts the *wiring* in a real DOM (jsdom):
//   - listeners registered and later removed in matched pairs (capture:true, same reference);
//   - a "block" decision genuinely stops the event in the capture phase — a listener on the target
//     never fires and the event is defaultPrevented — while a "pass" decision lets it through;
//   - the interceptor's own active-touch tally (finger count) and the isEnabled mutual-exclusion gate.
// jsdom lacks a PointerEvent constructor, so we synthesise pointer events from a plain Event with
// pointerType / pointerId defined on it — enough for the interceptor, which reads only those fields.

const POINTER_EVENT_TYPES = ["pointerdown", "pointermove", "pointerup", "pointercancel"];

function makePointerEvent(
  type: string,
  opts: { pointerType: string; pointerId?: number; cancelable?: boolean },
): Event {
  const event = new Event(type, { bubbles: true, cancelable: opts.cancelable ?? true });
  Object.defineProperty(event, "pointerType", { value: opts.pointerType, configurable: true });
  Object.defineProperty(event, "pointerId", { value: opts.pointerId ?? 1, configurable: true });
  return event;
}

/** container > child; interceptor attaches to container (capture), a spy listens on child (target). */
function makeNestedTargets() {
  const container = document.createElement("div");
  const child = document.createElement("div");
  container.appendChild(child);
  return { container, child };
}

describe("attachPenOnlyInterceptor — DOM wiring (jsdom)", () => {
  it("registers a capture-phase listener for all four pointer events, one shared reference", () => {
    const container = document.createElement("div");
    const addSpy = vi.spyOn(container, "addEventListener");

    attachPenOnlyInterceptor(container, () => true);

    const calls = addSpy.mock.calls;
    expect(calls.map((c) => c[0]).sort()).toEqual([...POINTER_EVENT_TYPES].sort());
    for (const call of calls) {
      expect((call[2] as AddEventListenerOptions).capture).toBe(true);
    }
    // All four share one function reference — this is what makes the remove pairing below sound.
    const handlers = new Set(calls.map((c) => c[1]));
    expect(handlers.size).toBe(1);
  });

  it("detach() removes exactly what it added — same type, same reference, same capture flag", () => {
    const container = document.createElement("div");
    const addSpy = vi.spyOn(container, "addEventListener");
    const removeSpy = vi.spyOn(container, "removeEventListener");

    const handle: PenOnlyInterceptorHandle = attachPenOnlyInterceptor(container, () => true);
    handle.detach();

    expect(removeSpy.mock.calls).toHaveLength(addSpy.mock.calls.length);
    for (const added of addSpy.mock.calls) {
      const match = removeSpy.mock.calls.find((r) => r[0] === added[0] && r[1] === added[1]);
      expect(match).toBeDefined();
      expect((match![2] as AddEventListenerOptions).capture).toBe(true);
    }
  });

  it("calling detach() twice does not throw (SpikePage useEffect cleanup may run again)", () => {
    const container = document.createElement("div");
    const handle = attachPenOnlyInterceptor(container, () => true);
    handle.detach();
    expect(() => handle.detach()).not.toThrow();
  });

  it("a single touch is blocked: the target listener never fires and the event is defaultPrevented", () => {
    const { container, child } = makeNestedTargets();
    const victim = vi.fn();
    child.addEventListener("pointerdown", victim);
    attachPenOnlyInterceptor(container, () => true);

    const event = makePointerEvent("pointerdown", { pointerType: "touch" }); // single finger -> block
    child.dispatchEvent(event);

    expect(victim).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it("a pen event passes: the target listener fires and the event is not defaultPrevented", () => {
    const { container, child } = makeNestedTargets();
    const victim = vi.fn();
    child.addEventListener("pointerdown", victim);
    attachPenOnlyInterceptor(container, () => true);

    const event = makePointerEvent("pointerdown", { pointerType: "pen" });
    child.dispatchEvent(event);

    expect(victim).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(false);
  });

  it("tracks active touch pointers: first finger blocked, second finger (two down) passes to target", () => {
    const { container, child } = makeNestedTargets();
    const victim = vi.fn();
    child.addEventListener("pointerdown", victim);
    attachPenOnlyInterceptor(container, () => true);

    child.dispatchEvent(makePointerEvent("pointerdown", { pointerType: "touch", pointerId: 1 }));
    expect(victim).not.toHaveBeenCalled(); // single touch -> blocked

    child.dispatchEvent(makePointerEvent("pointerdown", { pointerType: "touch", pointerId: 2 }));
    expect(victim).toHaveBeenCalledOnce(); // two fingers down -> gesture, reaches target
  });

  it("respects isEnabled=false (mutual exclusion with approach (a)): nothing is suppressed", () => {
    const { container, child } = makeNestedTargets();
    const victim = vi.fn();
    child.addEventListener("pointerdown", victim);
    attachPenOnlyInterceptor(container, () => false);

    const event = makePointerEvent("pointerdown", { pointerType: "touch" }); // would block if enabled
    child.dispatchEvent(event);

    expect(victim).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(false);
  });
});
