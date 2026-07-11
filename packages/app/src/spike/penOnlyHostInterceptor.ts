// Host adapter for approach (b) of the T-05 pen-only spike.
//
// Attaches capture-phase pointer listeners to the canvas container so that a "block" decision from
// decidePenOnlyEvent (the pure policy) stops the event before Excalidraw's own handlers run. This
// file is the DOM glue only; every pass/block judgement lives in penOnlyIntercept.ts and is unit-
// tested there. It tracks active *touch* pointer ids so the pure function receives an accurate
// finger count (pen pointers are excluded on purpose — a pen stroke landing on a resting palm must
// not be mistaken for a two-finger gesture).
//
// Known device-validation caveats (see docs/devplan-app-v1/spike-notes.md): Excalidraw binds some
// pointermove/pointerup handling to window rather than this container, and blocking a lone finger's
// pointerdown desyncs Excalidraw's own two-finger gesture detection. Whether this adapter yields
// clean palm rejection AND two-finger pan/zoom is exactly what the on-device matrix must judge.

import { decidePenOnlyEvent, type PointerEventKind } from "./penOnlyIntercept";

export interface PenOnlyInterceptorHandle {
  detach: () => void;
}

const POINTER_EVENTS: PointerEventKind[] = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
];

/**
 * Wire the pen-only policy to `target`'s capture-phase pointer events.
 *
 * @param target    the canvas container element.
 * @param isEnabled read at each event so the caller can flip approach (b) on/off without
 *                  re-attaching; when it returns false every event passes (mutual exclusion with
 *                  approach (a)).
 */
export function attachPenOnlyInterceptor(
  target: HTMLElement,
  isEnabled: () => boolean,
): PenOnlyInterceptorHandle {
  const activeTouchPointers = new Set<number>();

  const handle = (event: PointerEvent): void => {
    const eventType = event.type as PointerEventKind;

    // Grow the tally before deciding so a landing finger is counted; shrink it only after the
    // decision so a lone finger's pointerup still reports count 1 and is blocked consistently.
    if (event.pointerType === "touch" && eventType === "pointerdown") {
      activeTouchPointers.add(event.pointerId);
    }

    const decision = decidePenOnlyEvent(
      {
        pointerType: event.pointerType,
        eventType,
        activeTouchCount: activeTouchPointers.size,
      },
      isEnabled(),
    );

    if (
      event.pointerType === "touch" &&
      (eventType === "pointerup" || eventType === "pointercancel")
    ) {
      activeTouchPointers.delete(event.pointerId);
    }

    if (decision === "block") {
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.cancelable) event.preventDefault();
    }
  };

  const listener = handle as EventListener;
  for (const type of POINTER_EVENTS) {
    target.addEventListener(type, listener, { capture: true });
  }

  return {
    detach() {
      for (const type of POINTER_EVENTS) {
        target.removeEventListener(type, listener, { capture: true });
      }
      activeTouchPointers.clear();
    },
  };
}
