"use client";

import { useEffect } from "react";

// Mount only inside successfully resolved search details, never on a result card.
export function DiscoverOpen({ id, recordAction }: { id: string; recordAction: () => Promise<void> }) {
  useEffect(() => {
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", schedule);
        void recordAction().catch(() => {});
      }, 2000);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [id, recordAction]);
  return null;
}
