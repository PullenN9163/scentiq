"use client";

import { useSyncExternalStore } from "react";

import { effectsReduced } from "@/components/atelier/mist";

/** Told when the system's reduced-motion setting or the app's "Reduce effects" changes. */
function subscribe(changed: () => void): () => void {
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener?.("change", changed);
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-effects"] });
  return () => {
    query?.removeEventListener?.("change", changed);
    observer.disconnect();
  };
}

/** Whether motion should be kept still, live. */
export function useEffectsReduced(): boolean {
  return useSyncExternalStore(subscribe, effectsReduced, () => true);
}
