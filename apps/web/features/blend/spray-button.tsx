"use client";

import { SprayCan } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { SprayController, SprayStatus } from "./spray-control";
import { usePumpButton } from "./spray-press";
import styles from "./blend.module.css";

/** How long a finished spray stays noted, for members who see no mist. */
const NOTE_MS = 1600;

/**
 * The pump as a real button, for keyboards, screen readers and anyone who would rather not aim
 * for the bottle. It presses the same controller. Previewing never touches the blend or a wear.
 */
export function SprayButton({ spray, status, disabled, still }: { spray: SprayController; status: SprayStatus; disabled: boolean; still: boolean }) {
  const hint = useId();
  const press = usePumpButton(spray);
  const [note, setNote] = useState<string | null>(null);
  const last = useRef<SprayStatus>("idle");
  useEffect(() => {
    const before = last.current;
    last.current = status;
    if (status !== "idle") {
      // Said once as it starts, and once more only if it becomes a hold.
      const timer = setTimeout(() => setNote(status === "hold" ? "Spraying continuously" : null), 0);
      return () => clearTimeout(timer);
    }
    if (before === "idle") return;
    const now = setTimeout(() => setNote(before === "hold" ? "Spray stopped" : "Sprayed once"), 0);
    const later = setTimeout(() => setNote(null), NOTE_MS);
    return () => {
      clearTimeout(now);
      clearTimeout(later);
    };
  }, [status]);
  const rest = disabled ? "Add a fragrance to spray." : "Tap once or hold to spray.";
  return (
    <div className={styles.spray}>
      <button type="button" className={styles.sprayButton} data-status={status} disabled={disabled} aria-describedby={hint} {...press}>
        <SprayCan aria-hidden="true" />
        <span className={styles.sprayLabel}>Spray preview</span>
      </button>
      <span id={hint} className={styles.sprayHint}>{still && note ? note : rest}</span>
      <span className="sr-only" role="status">{note}</span>
    </div>
  );
}
