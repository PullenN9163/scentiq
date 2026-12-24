"use client";

import { X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/atelier/button";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Sheet } from "@/components/atelier/sheet";
import { accordFor } from "@/lib/accord";
import { motionTokens } from "@/lib/motion";
import { priceFrom } from "@/lib/price";
import type { FragranceSummary } from "@/types/api";

import { communityRating, detailHref, trail, wearTime } from "./discover-copy";
import styles from "./compare.module.css";

export const MOST_COMPARED = 3;

const list = new Intl.ListFormat("en-GB");
const accordsOf = (fragrance: FragranceSummary) => fragrance.top_accords ?? [];

/** What the chosen fragrances have in common, and what only one of them has. */
export function compareWords(items: readonly FragranceSummary[]): string {
  const [first, ...others] = items.map((item) => accordsOf(item).map((accord) => accord.toLowerCase()));
  const shared = first.filter((accord) => others.every((accords) => accords.includes(accord)));
  return shared.length ? `They share ${list.format(shared)}.` : "Their strongest accords have nothing in common.";
}

const ROWS: { label: string; value: (fragrance: FragranceSummary) => string | null }[] = [
  { label: "Led by", value: (fragrance) => accordsOf(fragrance).join(", ") || null },
  { label: "Wear time", value: wearTime },
  { label: "Trail", value: trail },
  { label: "Price", value: priceFrom },
  { label: "Rated", value: communityRating },
  { label: "Launched", value: (fragrance) => fragrance.release_year?.toString() ?? null },
  { label: "Strength", value: (fragrance) => fragrance.concentration?.replaceAll("_", " ") ?? null },
];

/** The tray that collects fragrances to compare, and the sheet that sets them side by side. */
export function CompareTray({ picking, items, onRemove, onDone }: { picking: boolean; items: FragranceSummary[]; onRemove: (id: string) => void; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AnimatePresence>
        {picking ? (
          <motion.div className={styles.tray} role="region" aria-label="Compare" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={motionTokens.settle}>
            <ul className={styles.chosen}>
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" aria-label={`Remove ${item.name} from the comparison`} onClick={() => onRemove(item.id)}>
                    <Plate fragrance={plateFragrance(item)} accord={accordFor(item)} className={styles.thumb} decorative compact sizes="44px" />
                    <X aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <p className={styles.count} role="status">{items.length === 0 ? `Pick up to ${MOST_COMPARED}` : items.length === 1 ? "Pick one more" : `${items.length} picked`}</p>
            <Button size="sm" disabled={items.length < 2} onClick={() => setOpen(true)}>Compare</Button>
            <Button size="sm" variant="text" onClick={onDone}>Done</Button>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <Sheet open={open && items.length > 1} onOpenChange={setOpen} title="Side by side" panelWidth={items.length > 2 ? 720 : 560}>
        {items.length > 1 ? <p className={styles.summary}>{compareWords(items)}</p> : null}
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <td />
                {items.map((item) => (
                  <th key={item.id} scope="col">
                    <Link href={detailHref(item.id)}>
                      <Plate fragrance={plateFragrance(item)} accord={accordFor(item)} className={styles.plate} decorative compact sizes="180px" />
                      <span className={styles.name}>{item.name}</span>
                    </Link>
                    <span className="at-caption">{item.brand.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.filter((row) => items.some((item) => row.value(item))).map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {items.map((item) => <td key={item.id}>{row.value(item) ?? <span className="at-caption">Not recorded</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Sheet>
    </>
  );
}
