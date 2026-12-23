"use client";

import { useEffect, useRef, useState } from "react";

import { resolveColor } from "@/components/atelier/mist";
import { accordVars, type AccordKey } from "@/lib/accord";
import { cn } from "@/lib/utils";

import { MistCanvas } from "./mist-canvas";
import styles from "./scene.module.css";

/**
 * The room behind a page: a photographed plaster wall whose leaf shadows sway, washed with an
 * accord's color, with mist drifting through it. Put it first inside a positioned parent.
 * Everything holds still, and the mist is left out, when effects are reduced.
 */
export function Scene({ accord = "amber", quiet = false, className }: { accord?: AccordKey; /** Step back, for pages being read. */ quiet?: boolean; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [tint, setTint] = useState<string | null>(null);
  // The canvas needs a real color, so read the token again when the accord or the theme changes.
  useEffect(() => {
    const read = () => { if (root.current) setTint(resolveColor(root.current, "--ac")); };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [accord]);
  return (
    <div ref={root} className={cn(styles.scene, className)} data-quiet={quiet} style={accordVars(accord)} aria-hidden="true">
      <div className={styles.photo} />
      <div className={cn(styles.photo, styles.sway)} />
      <div className={styles.wash} />
      {tint ? <MistCanvas color={tint} strength={0.55} source={[0.5, 0.75]} className={styles.mist} /> : null}
      <div className={styles.veil} />
    </div>
  );
}
