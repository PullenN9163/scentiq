"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Plate } from "@/components/atelier/plate";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Rail } from "@/components/atelier/rail";
import { accordFor, accordVars, type AccordKey } from "@/lib/accord";
import { motionTokens } from "@/lib/motion";
import type { DiscoveryResult, DiscoveryShelves, FragranceSummary } from "@/types/api";

import { recallShelves, rememberShelves } from "./discover-memory";
import { readShelf } from "./use-discover";
import type { DiscoverMode } from "./discover-copy";
import styles from "./discover-atelier.module.css";

/** Each mood wears one accord's color. */
const MOOD_ACCORDS: Record<string, AccordKey> = { cozy: "amber", clean: "aquatic", sun: "citrus", dark: "spicy", garden: "floral", dessert: "gourmand", woods: "woody", morning: "green" };

/** The shared shelves, or null while they load or when they cannot be read: the page is whole without them. */
export function useShelves(live: boolean, given?: DiscoveryShelves): DiscoveryShelves | null {
  const [shelves, setShelves] = useState<DiscoveryShelves | null>(() => given ?? (live ? recallShelves() : null));
  const missing = shelves === null;
  useEffect(() => {
    if (!live || !missing) return;
    const stop = new AbortController();
    void fetch("/api/discover/shelves", { signal: stop.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const next = (await response.json()) as DiscoveryShelves;
        if (stop.signal.aborted || !Array.isArray(next.moods)) return;
        rememberShelves(next);
        setShelves(next);
      })
      .catch(() => {});
    return () => stop.abort();
  }, [live, missing]);
  return shelves;
}

type Card = (fragrance: FragranceSummary, result?: DiscoveryResult) => ReactNode;

export function LikeShelves({ shelves, card }: { shelves: DiscoveryShelves; card: Card }) {
  return shelves.like.map(({ owned, items }) => (
    <Rail key={owned.id} title={<>Because you own <Link className={styles.quietLink} href={`/collection/${owned.id}`}>{owned.name}</Link></>} note="What people say it reminds them of.">
      {items.map((item) => <li key={item.id}>{card(item)}</li>)}
    </Rail>
  ));
}

/** Eight moods to pick from, and the shelf for the chosen one. */
export function MoodShelves({ moods, card }: { moods: DiscoveryShelves["moods"]; card: Card }) {
  const [key, setKey] = useState(moods[0]?.key);
  const mood = moods.find((entry) => entry.key === key) ?? moods[0];
  if (!mood) return null;
  return (
    <section className={styles.moods} aria-labelledby="discover-moods">
      <h2 id="discover-moods" className={styles.sectionTitle}>What are you in the mood for?</h2>
      <div className={styles.moodTiles} role="group" aria-labelledby="discover-moods">
        {moods.map((entry) => {
          const accord = MOOD_ACCORDS[entry.key] ?? "neutral";
          return (
            <button key={entry.key} type="button" className={styles.mood} style={accordVars(accord)} aria-pressed={entry.key === mood.key} onClick={() => setKey(entry.key)}>
              <span className={styles.moodName}>{entry.title}</span>
              <Plate fragrance={plateFragrance(entry.items[0])} accord={accord} className={styles.moodPlate} decorative compact sizes="160px" />
            </button>
          );
        })}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={mood.key} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={motionTokens.quick}>
          <Rail className={styles.moodRail} title={mood.title} note={`${mood.blurb}, in an order that suits your shelf.`}>
            {mood.items.map((item) => <li key={item.id}>{card(item)}</li>)}
          </Rail>
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

export function HouseShelf({ houses, onHouse }: { houses: DiscoveryShelves["houses"]; onHouse: (slug: string) => void }) {
  return (
    <Rail title="Browse by house" note="Every fragrance from the names you know." itemWidth={232}>
      {houses.map((house) => (
        <li key={house.slug}>
          <button type="button" className={styles.house} onClick={() => onHouse(house.slug)}>
            <Plate fragrance={plateFragrance(house.cover)} accord={accordFor(house.cover)} className={styles.housePlate} decorative compact sizes="232px" />
            <span className={styles.houseName}>{house.name}</span>
            <span className="at-caption">{house.fragrances.toLocaleString("en-GB")} {house.fragrances === 1 ? "fragrance" : "fragrances"}</span>
          </button>
        </li>
      ))}
    </Rail>
  );
}

export function NoteCloud({ notes, onNote }: { notes: DiscoveryShelves["notes"]; onNote: (slug: string) => void }) {
  return (
    <section aria-labelledby="discover-notes">
      <h2 id="discover-notes" className={styles.sectionTitle}>Follow a note</h2>
      <ul className={styles.notes}>
        {notes.map((note) => <li key={note.slug}><button type="button" onClick={() => onNote(note.slug)}>{note.name}</button></li>)}
      </ul>
    </section>
  );
}

const kept = new Map<DiscoverMode, { at: number; items: DiscoveryResult[] }>();

/** A shelf of recommendations in another direction. It loads as it comes near, and stays away if it cannot. */
export function DirectionShelf({ mode, title, note, onAll, card }: { mode: DiscoverMode; title: string; note: string; onAll: () => void; card: Card }) {
  const place = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<DiscoveryResult[] | null>(() => { const before = kept.get(mode); return before && Date.now() - before.at < 300_000 ? before.items : null; });
  const [failed, setFailed] = useState(false);
  const missing = items === null;
  useEffect(() => {
    if (!missing || !place.current) return;
    const stop = new AbortController();
    const load = () => readShelf({ mode }, stop.signal).then((next) => { kept.set(mode, { at: Date.now(), items: next }); setItems(next); }, () => { if (!stop.signal.aborted) setFailed(true); });
    if (typeof IntersectionObserver === "undefined") { void load(); return () => stop.abort(); }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); void load(); } }, { rootMargin: "600px" });
    observer.observe(place.current);
    return () => { observer.disconnect(); stop.abort(); };
  }, [missing, mode]);
  if (failed || items?.length === 0) return null;
  return (
    <div ref={place}>
      <Rail title={title} note={note} action={<button type="button" className={styles.seeAll} onClick={onAll}>See all</button>}>
        {items
          ? items.map((result) => <li key={result.fragrance.id}>{card(result.fragrance, result)}</li>)
          : Array.from({ length: 7 }, (_, index) => <li key={index} aria-hidden="true"><span className="at-skeleton" style={{ aspectRatio: "4 / 5" }} /><span className="at-skeleton" style={{ width: "70%", height: 14, marginTop: 10 }} /></li>)}
      </Rail>
    </div>
  );
}
