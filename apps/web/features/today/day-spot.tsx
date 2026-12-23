import type { ReactNode } from "react";

import { LedgeBottle, LedgeSign, LedgeStand } from "@/components/atelier/ledge";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { accordFor } from "@/lib/accord";

import styles from "./day-spot.module.css";

type Pictured = Parameters<typeof plateFragrance>[0] & Parameters<typeof accordFor>[0];

/** One day on the shelf: when it is and how warm above, its bottle, and what it is below. */
export function DaySpot({ day, note, fragrance, detail, empty }: { day: ReactNode; note?: ReactNode; fragrance: Pictured | null; detail?: ReactNode; /** Stands where a bottle would. */ empty?: ReactNode }) {
  return (
    <>
      <LedgeSign className={styles.sign}><b>{day}</b>{note ? <small>{note}</small> : null}</LedgeSign>
      {fragrance ? <LedgeBottle fragrance={plateFragrance(fragrance)} accord={accordFor(fragrance)} /> : <LedgeStand>{empty}</LedgeStand>}
      <span className={styles.words}>
        {fragrance ? <span className={styles.name}>{fragrance.name}</span> : null}
        {detail ? <span className={styles.detail}>{detail}</span> : null}
      </span>
    </>
  );
}
