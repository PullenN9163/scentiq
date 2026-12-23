import { Lock, LockOpen, X } from "lucide-react";

import { accordVars, accordFor } from "@/lib/accord";
import type { FragranceSummary } from "@/types/api";
import type { LayeringStackSuggestion } from "@/types/layering";

import { wholePercents } from "./bottle-model";
import { zoneLabels } from "./spray-zones";
import styles from "./blend.module.css";

type Item = LayeringStackSuggestion["items"][number];

/**
 * The recipe: what goes on, in what order, how many sprays and where. The numbers are the
 * server's; until its reading for these exact bottles arrives, the split is marked provisional
 * and no counts are shown. Locked bottles are the ones presets must keep.
 */
export function Recipe({ fragrances, items, locked, onLock, onRemove }: { fragrances: readonly FragranceSummary[]; items: readonly Item[] | null; locked: readonly string[]; onLock: (id: string) => void; onRemove: (id: string) => void }) {
  const rows = items ? items.map((item) => ({ fragrance: item.fragrance as Pick<FragranceSummary, "id" | "name" | "brand" | "top_accords" | "olfactory_family">, item })) : fragrances.map((fragrance) => ({ fragrance, item: null }));
  const shares = wholePercents(rows.map((row) => (row.item ? row.item.suggested_sprays : 1)));
  const alone = rows.length < 2;
  return (
    <div className={styles.recipe} data-provisional={!items && !alone}>
      {alone ? null : (
        <div className={styles.ratio} aria-hidden="true">
          {rows.map((row, index) => <span key={row.fragrance.id} style={{ ...accordVars(accordFor(row.fragrance)), flexGrow: shares[index] }} />)}
        </div>
      )}
      <ol className={styles.steps} aria-label="Recipe, in application order">
        {rows.map(({ fragrance, item }, index) => {
          const zones = (item?.zones ?? []).map((zone) => `${zoneLabels[zone.zone]} ×${zone.sprays}`).join(" · ");
          return (
            <li key={fragrance.id} className={styles.step} style={accordVars(accordFor(fragrance))}>
              <span className={styles.stepOrder} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
              <span className={styles.stepName}>
                <strong>{fragrance.name}</strong>
                <span>{zones || fragrance.brand?.name}</span>
              </span>
              {item ? (
                <span className={styles.stepAmount}>
                  <strong>{item.suggested_sprays} {item.suggested_sprays === 1 ? "spray" : "sprays"}</strong>
                  <span>{shares[index]}%</span>
                </span>
              ) : null}
              {alone ? null : (
                <button type="button" className={styles.stepLock} aria-pressed={locked.includes(fragrance.id)} aria-label={`Lock ${fragrance.name}`} onClick={() => onLock(fragrance.id)}>
                  {locked.includes(fragrance.id) ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
                </button>
              )}
              <button type="button" className={styles.stepRemove} aria-label={`Take ${fragrance.name} out of the blend`} onClick={() => onRemove(fragrance.id)}><X aria-hidden="true" /></button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
