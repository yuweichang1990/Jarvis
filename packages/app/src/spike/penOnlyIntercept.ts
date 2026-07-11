// Pure pen-only policy for approach (b) of the T-05 spike.
//
// Approach (b) is the "host interception" candidate: the spike page attaches a capture-phase
// pointer listener and, before Excalidraw ever sees the event, asks this function whether the
// event should reach the canvas as ink ("pass") or be swallowed ("block"). Keeping the whole
// decision in one pure function means the device-facing behaviour — palm rejection, two-finger
// pan/zoom, pen drawing — is unit-testable off the iPad (the real-device matrix in
// docs/devplan-app-v1/spike-notes.md then judges whether the policy actually feels right).
//
// Approach (a) instead relies on Excalidraw's built-in penMode; the two approaches are mutually
// exclusive (see spike-notes "如何切換兩案"). This module is only consulted while approach (b) is
// the active mode; passing penOnlyEnabled=false short-circuits every decision to "pass" so the
// host never fights approach (a).

export type PointerEventKind =
  | "pointerdown"
  | "pointermove"
  | "pointerup"
  | "pointercancel";

export interface PointerSample {
  /** Browser PointerEvent.pointerType: "pen" | "touch" | "mouse" | "" | (vendor-specific). */
  pointerType: string;
  /** Which pointer event this is. */
  eventType: PointerEventKind;
  /**
   * Number of *touch* pointers currently down at decision time, including this event when it is
   * itself a touch. Counted per-pointerType on purpose: a pen stroke landing while a palm rests
   * must not be seen as a two-finger gesture, so pen pointers are excluded from this tally.
   */
  activeTouchCount: number;
}

export type PenOnlyDecision = "pass" | "block";

const GESTURE_TOUCH_THRESHOLD = 2;

/**
 * Decide whether one pointer event should reach Excalidraw as ink.
 *
 * Rules, in priority order:
 *  1. Interception off  -> pass (approach (a) owns the behaviour; host stays out of the way).
 *  2. pointercancel     -> pass (never swallow a cancel; it only helps clear pointer state).
 *  3. pen               -> pass (the pen always draws — this is the whole point of pen-only).
 *  4. mouse             -> pass (desktop convenience; pen-only targets touch/palm, not the mouse).
 *  5. touch / unknown   -> pass when >=2 fingers are down (pan/zoom gesture), else block
 *                          (single finger or resting palm = the ink we must reject).
 *
 * Deliberately ignores event.button / event.buttons: the Apple Pencil's eraser end still reports
 * pointerType "pen", so rule 3 passes it and Excalidraw decides draw-vs-erase itself. Pen-only is a
 * question of *who* is touching (pen vs finger/palm), not *what* they intend, so the button state
 * is Excalidraw's business, not this gate's.
 */
export function decidePenOnlyEvent(
  sample: PointerSample,
  penOnlyEnabled: boolean,
): PenOnlyDecision {
  if (!penOnlyEnabled) return "pass";
  if (sample.eventType === "pointercancel") return "pass";
  if (sample.pointerType === "pen") return "pass";
  if (sample.pointerType === "mouse") return "pass";
  return sample.activeTouchCount >= GESTURE_TOUCH_THRESHOLD ? "pass" : "block";
}
