import Link from "next/link";

import { Ledge, LedgeSpot, LedgeStand } from "@/components/atelier/ledge";
import { accordFor, accordVars } from "@/lib/accord";
import type { TemperatureUnit } from "@/types/api";
import type { WearPlan } from "@/types/wear-intelligence";

import { DaySpot } from "./day-spot";
import { selectedCandidate, weekGlance } from "./today-copy";
import styles from "./week-glance.module.css";

/**
 * "This week" on Today: the coming days' bottles standing on the shelf. Every
 * one opens the Week page. With no plan, only the "Open week" link remains.
 */
export function WeekGlance({ plan, today, unit }: { plan: WearPlan | null; today: string; unit: TemperatureUnit | null | undefined }) {
  const entries = weekGlance(plan, today, unit).slice(0, 6);
  return (
    <section className={styles.section} aria-labelledby="this-week">
      <div className={styles.head}>
        <h2 id="this-week" className={styles.title}>This week</h2>
        <Link href="/week" className={styles.open}>Open week</Link>
      </div>
      {entries.length > 0 ? (
        <Ledge as="ol" label="The days ahead" signed days={entries.length}>
          {entries.map((entry, index) => {
            const { fragrance } = selectedCandidate(entry.recommendation);
            return (
              <LedgeSpot key={entry.date} index={index} style={accordVars(accordFor(fragrance))}>
                <Link href="/week" className={styles.day} aria-label={`${entry.weekday}: ${fragrance.name}`}>
                  <DaySpot day={entry.weekday} note={entry.forecast} fragrance={fragrance} detail={entry.caption.split(" · ")[1]} />
                </Link>
              </LedgeSpot>
            );
          })}
        </Ledge>
      ) : null}
    </section>
  );
}

export function WeekGlanceSkeleton() {
  return (
    <section className={styles.section} aria-hidden="true">
      <div className={styles.head}><span className="at-skeleton" style={{ width: 180, height: 34 }} /></div>
      <Ledge as="ol" signed days={6}>
        {Array.from({ length: 6 }, (_, index) => <LedgeSpot key={index} index={index}><LedgeStand><span className="at-skeleton" style={{ width: 72, height: 130 }} /></LedgeStand></LedgeSpot>)}
      </Ledge>
    </section>
  );
}
