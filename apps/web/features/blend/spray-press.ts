"use client";

import { useMemo, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

import type { SprayController } from "./spray-control";

/** A native click this soon after a press belongs to it; a later one stands alone. */
const SAME_GESTURE_MS = 700;

/** Pointer handlers that press the pump: shared by the bottle's own actuator and the button. */
export function usePumpPointer(spray: SprayController) {
  return useMemo(() => {
    const end = (event: PointerEvent<HTMLElement>) => spray.release(`pointer-${event.pointerId}`);
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        // One finger, one button. Further touches and right-clicks never spray.
        if (event.isPrimary === false || event.button > 0) return;
        event.stopPropagation();
        if (!spray.press(`pointer-${event.pointerId}`)) return;
        // Keep the press through small slips of the finger, until it really lifts.
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // The pointer is already gone; its up or cancel still ends the press.
        }
        if (event.pointerType === "touch") navigator.vibrate?.(8);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
      // A long press is a spray, not a request for the browser's menu.
      onContextMenu: (event: MouseEvent<HTMLElement>) => event.preventDefault(),
    };
  }, [spray]);
}

/** Everything a native button needs to act as the pump: pointer, keys and assistive clicks. */
export function usePumpButton(spray: SprayController) {
  const pointer = usePumpPointer(spray);
  const lastPress = useRef(-SAME_GESTURE_MS);
  return {
    ...pointer,
    onPointerDown(event: PointerEvent<HTMLElement>) {
      lastPress.current = performance.now();
      pointer.onPointerDown(event);
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      lastPress.current = performance.now();
      pointer.onPointerUp(event);
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.key !== " " && event.key !== "Enter") return;
      // Handled here, so the browser adds no click of its own.
      event.preventDefault();
      if (!event.repeat) spray.press("key");
    },
    onKeyUp(event: KeyboardEvent<HTMLElement>) {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      spray.release("key");
    },
    onBlur: () => spray.release("key"),
    /** Screen readers and voice control click without pressing: give them one full tap. */
    onClick() {
      if (performance.now() - lastPress.current > SAME_GESTURE_MS) spray.tap();
    },
  };
}
