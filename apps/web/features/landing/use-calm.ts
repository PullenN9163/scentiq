"use client";

import { useSyncExternalStore } from "react";

import { effectsReduced } from "@/components/atelier/mist";

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener?.("change", onChange);
  return () => query?.removeEventListener?.("change", onChange);
}

/** True when movement should be left out: the system setting or "Reduce effects". */
export function useCalm(): boolean {
  return useSyncExternalStore(subscribe, effectsReduced, () => true);
}
