import Link from "next/link";
import type { CSSProperties } from "react";

import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { StandingBottle } from "@/components/atelier/standing-bottle";
import { accordFor, accordVars } from "@/lib/accord";
import type { LayeringStackSuggestion } from "@/types/layering";

import styles from "./fragrance.module.css";
import cards from "./layers-well-with.module.css";

type Member = LayeringStackSuggestion["items"][number]["fragrance"];
type Partner = { fragrance: Member; suggestion: LayeringStackSuggestion };

/** Up to three distinct partners for an anchor, best suggestion first. */
export function layeringPartners(anchorId: string, suggestions: readonly LayeringStackSuggestion[], limit = 3): Partner[] {
  const seen = new Set<string>([anchorId]);
  const partners: Partner[] = [];
  for (const suggestion of [...suggestions].sort((a, b) => b.score - a.score)) {
    for (const item of [...suggestion.items].sort((a, b) => a.application_order - b.application_order)) {
      if (seen.has(item.fragrance.id)) continue;
      seen.add(item.fragrance.id);
      partners.push({ fragrance: item.fragrance, suggestion });
      if (partners.length >= limit) return partners;
    }
  }
  return partners;
}

/** "Layers well with": the best partners on the member's shelf, and why. Hidden with none. */
export function LayersWellWith({ anchorId, suggestions, heading: Heading = "h3" }: { anchorId: string; suggestions: readonly LayeringStackSuggestion[]; heading?: "h2" | "h3" }) {
  const partners = layeringPartners(anchorId, suggestions);
  if (partners.length === 0) return null;
  const anchor = suggestions.flatMap((suggestion) => suggestion.items).find((item) => item.fragrance.id === anchorId)?.fragrance;
  return (
    <section className={styles.section} data-area="layers" aria-labelledby={`${anchorId}-layers`}>
      <Heading id={`${anchorId}-layers`} className={styles.heading}>
        Layers well with
        <Link className={styles.headingLink} href={`/layering?a=${anchorId}`}>Open in Blend →</Link>
      </Heading>
      <ul className={cards.pairs}>
        {partners.map(({ fragrance, suggestion }) => {
          // The score and the reason are for the whole blend, so they only stand for a pair of two.
          const pair = suggestion.items.length === 2;
          return (
            <li key={fragrance.id}>
              <Link className={cards.pair} href={`/layering?stack=${anchorId},${fragrance.id}&mode=${suggestion.mode}`} style={accordVars(accordFor(fragrance))}>
                <span className={cards.stand} aria-hidden="true">
                  {anchor ? <StandingBottle fragrance={plateFragrance(anchor)} accord={accordFor(anchor)} className={cards.anchor} /> : null}
                  <StandingBottle fragrance={plateFragrance(fragrance)} accord={accordFor(fragrance)} />
                </span>
                <span className={cards.words}>
                  <b>{fragrance.name}</b>
                  <span className="at-caption">{fragrance.brand.name}{pair && suggestion.verdict ? ` · ${suggestion.verdict}` : ""}</span>
                  {pair && suggestion.reasons?.[0] ? <span className={cards.reason}>{suggestion.reasons[0]}</span> : null}
                </span>
                {pair && suggestion.score_percent ? <span className={cards.score}><span className="sr-only">Score </span>{suggestion.score_percent}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LayersWellWithSkeleton() {
  return (
    <section className={styles.section} data-area="layers" aria-hidden="true">
      <span className="at-skeleton" style={{ width: 180, height: 26, marginBottom: 16 }} />
      <div className={cards.pairs}>
        {[0, 1, 2].map((index) => <span key={index} className="at-skeleton" style={{ borderRadius: 22, height: 220, "--i": index } as CSSProperties} />)}
      </div>
    </section>
  );
}
