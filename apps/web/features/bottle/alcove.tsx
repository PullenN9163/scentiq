import type { ReactNode } from "react";

import type { PlateFragrance } from "@/components/atelier/plate-fragrance";
import type { AccordKey } from "@/lib/accord";
import { cn } from "@/lib/utils";

import styles from "./alcove.module.css";
import { BottleStage } from "./bottle-stage";

/** The bottle a page is about, in a lit alcove, ready to be turned. */
export function Alcove({ fragrance, accord, className, layoutId, children }: { fragrance: PlateFragrance; accord: AccordKey; className?: string; layoutId?: string; children?: ReactNode }) {
  return (
    <div className={cn(styles.alcove, className)}>
      <BottleStage fragrance={fragrance} accord={accord} className={styles.niche} layoutId={layoutId} sizes="(max-width: 700px) 80vw, 440px" />
      {children}
    </div>
  );
}

export function AlcoveSkeleton({ className }: { className?: string }) {
  return <div className={cn(styles.alcove, className)} aria-hidden="true"><span className={cn("at-skeleton", styles.niche)} /></div>;
}
