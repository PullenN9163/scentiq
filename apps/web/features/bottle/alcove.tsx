import type { ReactNode } from "react";

import { Plate } from "@/components/atelier/plate";
import type { PlateFragrance } from "@/components/atelier/plate-fragrance";
import type { AccordKey } from "@/lib/accord";
import { cn } from "@/lib/utils";

import styles from "./alcove.module.css";

/** The bottle a page is about, in a lit alcove. */
export function Alcove({ fragrance, accord, className, layoutId, children }: { fragrance: PlateFragrance; accord: AccordKey; className?: string; layoutId?: string; children?: ReactNode }) {
  return (
    <div className={cn(styles.alcove, className)} data-testid="bottle-stage">
      <Plate fragrance={fragrance} accord={accord} className={styles.niche} layoutId={layoutId} priority sizes="(max-width: 700px) 80vw, 440px" />
      {/* Shown only while the plate has no picture of the real bottle. */}
      <p className={cn("at-caption", styles.stand)}>An unbranded ScentIQ bottle, not {fragrance.brand}&apos;s own packaging</p>
      {children}
    </div>
  );
}

export function AlcoveSkeleton({ className }: { className?: string }) {
  return <div className={cn(styles.alcove, className)} aria-hidden="true"><span className={cn("at-skeleton", styles.niche)} /></div>;
}
