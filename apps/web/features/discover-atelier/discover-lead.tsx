"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/atelier/button";
import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Alcove } from "@/features/bottle/alcove";
import { accordFor, accordVars } from "@/lib/accord";
import { idleState } from "@/lib/action-state";
import { motionTokens } from "@/lib/motion";
import { priceFrom } from "@/lib/price";
import { addToCollection } from "@/lib/server/actions";
import { cn } from "@/lib/utils";
import type { DiscoveryResult } from "@/types/api";

import { communityRating, detailHref, ledBy, reasonFor, suitsWords, trail, wearTime } from "./discover-copy";
import { forgetDiscover } from "./discover-memory";
import { useSaveToWishlist } from "./heart-button";
import { rememberSuits } from "./suits-memory";
import styles from "./discover-atelier.module.css";

/** The best few picks, one at a time: its bottle in a lit alcove, and why it was chosen. */
export function DiscoverLead({ picks, chosen, onChoose, wishlist, wishlistUnavailable, onSaved }: { picks: DiscoveryResult[]; chosen: number; onChoose: (index: number) => void; wishlist: readonly string[]; wishlistUnavailable: boolean; onSaved: (id: string) => void }) {
  const result = picks[chosen] ?? picks[0];
  const accord = accordFor(result.fragrance);
  return (
    <section className={styles.lead} style={accordVars(accord)} aria-labelledby="discover-hero-name" data-testid="discover-hero">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={result.fragrance.id} className={styles.leadPick} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motionTokens.quick}>
          <LeadPick result={result} saved={wishlist.includes(result.fragrance.id)} wishlistUnavailable={wishlistUnavailable} onSaved={onSaved} />
        </motion.div>
      </AnimatePresence>
      {picks.length > 1 ? (
        <div className={styles.picks} role="group" aria-label="Your top picks">
          {picks.map((pick, index) => (
            <button key={pick.fragrance.id} type="button" className={styles.pick} aria-pressed={index === chosen} aria-label={`Show ${pick.fragrance.name}`} onClick={() => onChoose(index)}>
              <Plate fragrance={plateFragrance(pick.fragrance)} accord={accordFor(pick.fragrance)} className={styles.pickPlate} decorative compact sizes="72px" />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function LeadPick({ result, saved, wishlistUnavailable, onSaved }: { result: DiscoveryResult; saved: boolean; wishlistUnavailable: boolean; onSaved: (id: string) => void }) {
  const router = useRouter();
  const { fragrance } = result;
  const { pending, save } = useSaveToWishlist(fragrance.id, onSaved);
  const [adding, startAdding] = useTransition();
  const [owned, setOwned] = useState(false);
  const facts = [wearTime(fragrance), trail(fragrance), communityRating(fragrance), priceFrom(fragrance)].filter(Boolean);
  function own() {
    const data = new FormData();
    data.set("fragrance_id", fragrance.id);
    data.set("status", "owned");
    data.set("ownership_type", "bottle");
    startAdding(async () => {
      const response = await addToCollection(idleState, data);
      if (response.status === "error") { toast.error(response.message ?? "Could not add it to your shelf. Try again."); return; }
      setOwned(true);
      forgetDiscover();
      toast.success("Added to your shelf");
      router.refresh();
    });
  }
  return (
    <>
      <div className={styles.leadCopy}>
        <p className={cn("at-overline", styles.leadHouse)}>{fragrance.brand.name}</p>
        <h2 id="discover-hero-name" className={styles.leadName}><Link href={detailHref(fragrance.id)} onClick={() => rememberSuits(fragrance.id, suitsWords(result))}>{fragrance.name}</Link></h2>
        <p className={styles.leadReason}>{ledBy(fragrance) ? <>{ledBy(fragrance)} </> : null}<span>{reasonFor(result)}</span></p>
        {facts.length ? <ul className={styles.facts}>{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : null}
        <div className={styles.leadActions}>
          <Button disabled={pending || saved || wishlistUnavailable} onClick={save}>{saved ? "On your wishlist" : pending ? "Saving…" : "Add to wishlist"}</Button>
          <Button variant="soft" disabled={adding || owned} onClick={own}>{owned ? "On your shelf" : "I own this"}</Button>
        </div>
      </div>
      <Alcove fragrance={plateFragrance(fragrance)} accord={accordFor(fragrance)} className={styles.alcove} />
    </>
  );
}
