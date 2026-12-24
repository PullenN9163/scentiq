"use client";

import { ArrowLeft, Check, GitCompareArrows, Plus, SlidersHorizontal, X } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/atelier/button";
import { Chip } from "@/components/atelier/chip";
import { FragranceCard } from "@/components/atelier/fragrance-card";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { SegmentedControl } from "@/components/atelier/segmented-control";
import { Sheet } from "@/components/atelier/sheet";
import { AtelierEmpty } from "@/components/atelier/states";
import { PageScene } from "@/components/atmosphere/page-scene";
import { AlcoveSkeleton } from "@/features/bottle/alcove";
import { useRegisterFragranceList } from "@/features/fragrance/fragrance-list-context";
import { accordFor } from "@/lib/accord";
import { motionTokens } from "@/lib/motion";
import { priceFrom } from "@/lib/price";
import { cn } from "@/lib/utils";
import type { DiscoveryResult, DiscoveryShelves, FragranceSummary } from "@/types/api";

import { CatalogInput } from "../discover/catalog-input";

import { CompareTray, MOST_COMPARED } from "./compare";
import { FAMILY_CHOICES, GENDER_CHOICES, MODES, SEASON_CHOICES, SORT_CHOICES, VALUE_CHOICES, detailHref, discoverHref, filterCount, slugWords, suitsWords, toMode, type CatalogSort, type DiscoverFilters, type DiscoverMode } from "./discover-copy";
import { DiscoverLead } from "./discover-lead";
import { DirectionShelf, HouseShelf, LikeShelves, MoodShelves, NoteCloud, useShelves } from "./discover-shelves";
import { HeartButton } from "./heart-button";
import { rememberSuits } from "./suits-memory";
import { useDiscover } from "./use-discover";
import styles from "./discover-atelier.module.css";

/** Picks shown one at a time at the top; the rest go in the grid. */
const LEAD = 6;

/**
 * The Atelier Discover: a lead pick in its own room, shelves to browse, and a grid that keeps
 * going. Searching, or choosing a house or a note, turns the page over to the whole catalog.
 */
export function DiscoverAtelier({
  results: initialResults,
  catalogResults = [],
  shelves: givenShelves,
  query = "",
  mode = "balance",
  selectedSeason = "",
  selectedFamily = "",
  selectedGender = "",
  selectedMinimumValue = "",
  selectedHouse = "",
  selectedNote = "",
  selectedSort = "",
  wishlistIds = [],
  liveMode = false,
  recommendationError,
}: {
  results: DiscoveryResult[];
  catalogResults?: FragranceSummary[];
  /** Shelves to show without asking for them. */
  shelves?: DiscoveryShelves;
  query?: string;
  mode?: string;
  selectedSeason?: string;
  selectedFamily?: string;
  selectedGender?: string;
  selectedMinimumValue?: string;
  selectedHouse?: string;
  selectedNote?: string;
  selectedSort?: string;
  wishlistIds?: string[];
  liveMode?: boolean;
  recommendationError?: string;
}) {
  const router = useRouter();
  const [initial] = useState(() => ({
    query: query.slice(0, 120),
    filters: { mode: toMode(mode), season: selectedSeason, family: selectedFamily, gender: selectedGender, minimum_value: selectedMinimumValue, house: selectedHouse, note: selectedNote, sort: (SORT_CHOICES.find((choice) => choice.value === selectedSort)?.value ?? "") as CatalogSort } satisfies DiscoverFilters,
  }));
  const discover = useDiscover({ initial, results: initialResults, matches: catalogResults, wishlistIds, live: liveMode, feedProblem: recommendationError });
  const { view, catalog, results, matches, busy, loadingMore, wishlist, wishlistUnavailable, sessionExpired, searchError, feedError } = discover;
  const { filters } = view;
  const searching = view.query.trim().length > 0;
  const shelves = useShelves(liveMode, givenShelves);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [chosen, setChosen] = useState({ list: "", index: 0 });
  const [picking, setPicking] = useState(false);
  const [compared, setCompared] = useState<FragranceSummary[]>([]);

  const count = filterCount(filters);
  const home = !catalog && count === 0 && filters.mode === "balance";
  const picks = results.slice(0, LEAD);
  const rest = results.slice(LEAD);
  // A new list starts again from its first pick.
  const listKey = picks[0]?.fragrance.id ?? "";
  const leadIndex = chosen.list === listKey ? Math.min(chosen.index, picks.length - 1) : 0;
  const room = catalog ? accordFor(matches[0] ?? {}) : accordFor(picks[leadIndex]?.fragrance ?? {});
  useRegisterFragranceList(catalog ? matches.map((item) => item.id) : results.map((result) => result.fragrance.id));

  function go(nextQuery: string, nextFilters: DiscoverFilters) {
    if (liveMode || nextFilters.house || nextFilters.note) discover.show(nextQuery, nextFilters);
    else router.push(discoverHref(nextQuery, nextFilters));
  }
  const change = (part: Partial<DiscoverFilters>) => go(view.query, { ...filters, ...part });
  const cleared: Partial<DiscoverFilters> = { season: "", family: "", gender: "", minimum_value: "" };
  function browse(part: Partial<DiscoverFilters>) {
    go("", { ...filters, ...cleared, mode: "balance", house: "", note: "", sort: "", ...part });
    window.scrollTo?.({ top: 0 });
  }
  function onQuery(value: string) {
    // Typing leaves the browsed house or note, which would otherwise hide most matches.
    const next = { ...filters, house: "", note: "", sort: "" as const };
    if (liveMode || value.trim()) discover.show(value, next, false);
    else { discover.show("", next, false); router.push(discoverHref("", next)); }
  }

  const toggleCompared = (fragrance: FragranceSummary) => setCompared((current) => current.some((item) => item.id === fragrance.id) ? current.filter((item) => item.id !== fragrance.id) : current.length < MOST_COMPARED ? [...current, fragrance] : current);
  const card = (fragrance: FragranceSummary, result?: DiscoveryResult): ReactNode => {
    const picked = compared.some((item) => item.id === fragrance.id);
    return (
      <FragranceCard
        fragrance={plateFragrance(fragrance)}
        accord={accordFor(fragrance)}
        href={detailHref(fragrance.id, view.query)}
        selected={picking && picked}
        onOpen={() => { if (result) rememberSuits(fragrance.id, suitsWords(result)); }}
        footer={priceFrom(fragrance) ? <span className={cn("at-caption", styles.price)}>{priceFrom(fragrance)}</span> : null}
        corner={picking ? (
          <button type="button" className={styles.heart} aria-pressed={picked} aria-label={`Compare ${fragrance.name}`} disabled={!picked && compared.length >= MOST_COMPARED} onClick={() => toggleCompared(fragrance)}>{picked ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}</button>
        ) : <HeartButton fragranceId={fragrance.id} name={fragrance.name} saved={wishlist.includes(fragrance.id)} unavailable={wishlistUnavailable} onSaved={discover.markSaved} />}
      />
    );
  };

  const place = filters.house
    ? { kind: "House", name: matches[0]?.brand.slug === filters.house ? matches[0].brand.name : shelves?.houses.find((house) => house.slug === filters.house)?.name ?? slugWords(filters.house) }
    : filters.note
      ? { kind: "Note", name: shelves?.notes.find((note) => note.slug === filters.note)?.name ?? slugWords(filters.note) }
      : null;
  const active = ([["family", FAMILY_CHOICES.map((family) => [family, family])], ["season", SEASON_CHOICES], ["gender", GENDER_CHOICES], ["minimum_value", VALUE_CHOICES]] as [keyof DiscoverFilters & ("family" | "season" | "gender" | "minimum_value"), [string, string][]][])
    .filter(([key]) => filters[key])
    .map(([key, choices]) => ({ key, label: choices.find(([value]) => value === filters[key])?.[1] ?? filters[key] }));
  const showLead = !catalog && !feedError && picks.length > 0;

  return (
    <PageScene accord={room} tall={showLead}>
      <div className="at-page" aria-busy={busy || loadingMore}>
        <header className={styles.header}>
          <h1 className={styles.title}>Discover</h1>
          <div className={styles.searchRow}>
            <CatalogInput className={styles.search} label="Search the catalog" query={view.query} pictures
              matches={searching && !busy && !searchError && !sessionExpired ? matches : []}
              onChange={onQuery} onEnter={() => { if (!liveMode) router.push(discoverHref(view.query, filters)); }}>
              {view.query ? <button type="button" className={styles.clearSearch} aria-label="Clear search" onClick={() => onQuery("")}><X aria-hidden="true" /></button> : null}
            </CatalogInput>
            <Button variant="soft" className={styles.tool} onClick={() => setFiltersOpen(true)}><SlidersHorizontal aria-hidden="true" />Filters{count ? ` · ${count}` : ""}</Button>
            <Button variant="soft" className={styles.tool} aria-pressed={picking} aria-label="Compare fragrances" onClick={() => { setPicking(!picking); setCompared([]); }}><GitCompareArrows aria-hidden="true" /><span className={styles.toolWord}>Compare</span></Button>
          </div>
          {!catalog ? (
            <SegmentedControl<DiscoverMode> label="Discovery direction" className={styles.modes} value={filters.mode} onChange={(next) => change({ mode: next })} segments={MODES.map((entry) => ({ value: entry.value, label: entry.label, shortLabel: entry.shortLabel }))} />
          ) : null}
          {active.length ? (
            <ul className={styles.active} aria-label="Active filters">
              {active.map(({ key, label }) => <li key={key}><button type="button" aria-label={`Remove filter: ${label}`} onClick={() => change({ [key]: "" })}>{label}<X aria-hidden="true" /></button></li>)}
            </ul>
          ) : null}
        </header>

        {sessionExpired ? <p className="at-error" role="alert">Your session expired. <Link href="/sign-in">Sign in again</Link> to continue.</p> : null}

        {place ? (
          <div className={styles.place}>
            <button type="button" className={styles.back} onClick={() => browse({})}><ArrowLeft aria-hidden="true" />All of Discover</button>
            <p className="at-overline">{place.kind}</p>
            <h2 className={styles.placeName}>{place.name}</h2>
            <SegmentedControl<CatalogSort> label="Order" value={filters.sort || "popular"} onChange={(sort) => change({ sort })} segments={SORT_CHOICES} />
          </div>
        ) : null}

        {catalog ? (
          <>
            {searchError && !busy ? <ErrorLine message={searchError} onRetry={discover.retry} /> : null}
            {matches.length > 0 ? (
              <section className={busy ? styles.stale : undefined} aria-label={busy || searchError ? "Previous catalog results" : `Catalog results for ${place?.name ?? view.query}`}>
                {!searchError && searching ? <p className="at-caption" role="status">{busy ? `Searching for ${view.query}…` : `${matches.length}${discover.more ? "+" : ""} fragrances found for ${view.query}.`}</p> : null}
                <Grid>{matches.map((fragrance) => ({ id: fragrance.id, node: card(fragrance) }))}</Grid>
              </section>
            ) : busy ? (
              <><p className="sr-only" role="status">Searching the catalog…</p><GridSkeleton /></>
            ) : searchError || sessionExpired ? null : (
              <AtelierEmpty title="Nothing matches" action={<Button variant="text" onClick={() => browse({})}>Clear filters</Button>}>Try part of a fragrance name or house.</AtelierEmpty>
            )}
          </>
        ) : feedError ? (
          <ErrorLine message={feedError} onRetry={() => (liveMode ? discover.retry() : router.refresh())} title="Recommendations are taking a moment" />
        ) : picks.length > 0 ? (
          <div className={cn(busy && styles.stale)}>
            <DiscoverLead picks={picks} chosen={leadIndex} onChoose={(index) => setChosen({ list: listKey, index })} wishlist={wishlist} wishlistUnavailable={wishlistUnavailable} onSaved={discover.markSaved} />
          </div>
        ) : busy ? (
          <LeadSkeleton />
        ) : (
          <AtelierEmpty art title="Nothing matches" action={count ? <Button variant="text" onClick={() => change(cleared)}>Clear filters</Button> : <Button asChild variant="outline"><Link href="/collection">Add fragrances</Link></Button>}>
            {count ? "Broaden the filters to see more." : "Add owned fragrances and ScentIQ can suggest what comes next. It will not invent a match."}
          </AtelierEmpty>
        )}

        {home ? (
          <div className={styles.shelves}>
            {shelves ? <LikeShelves shelves={shelves} card={card} /> : null}
            {shelves ? <MoodShelves moods={shelves.moods} card={card} /> : null}
            {liveMode && picks.length > 0 ? <DirectionShelf mode="seasonal" title="Right for the season" note="Your picks, for the weather ahead." onAll={() => browse({ mode: "seasonal" })} card={card} /> : null}
            {shelves?.houses.length ? <HouseShelf houses={shelves.houses} onHouse={(house) => browse({ house })} /> : null}
            {liveMode && picks.length > 0 ? <DirectionShelf mode="explore" title="Somewhere new" note="Further from what you wear now, and still worth a try." onAll={() => browse({ mode: "explore" })} card={card} /> : null}
            {shelves?.notes.length ? <NoteCloud notes={shelves.notes} onNote={(note) => browse({ note })} /> : null}
          </div>
        ) : null}

        {!catalog && !feedError && rest.length > 0 ? (
          <section className={styles.more} aria-labelledby="more-for-you">
            <h2 id="more-for-you" className={styles.sectionTitle}>More for you</h2>
            <Grid>{rest.map((result) => ({ id: result.fragrance.id, node: card(result.fragrance, result) }))}</Grid>
          </section>
        ) : null}

        {discover.more && !busy && !(catalog ? searchError || matches.length === 0 : feedError || results.length === 0) ? (
          <Endless loading={loadingMore} error={discover.moreError} onMore={discover.loadMore} />
        ) : null}
        {wishlistUnavailable && liveMode && !busy ? <p className="at-caption" role="status">Wishlist status is temporarily unavailable. Hearts return when it is back.</p> : null}
      </div>

      <CompareTray picking={picking} items={compared} onRemove={(id) => setCompared((current) => current.filter((item) => item.id !== id))} onDone={() => { setPicking(false); setCompared([]); }} />
      <Sheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filters"
        footer={<div className={styles.sheetActions}><Button onClick={() => setFiltersOpen(false)}>Show results</Button><Button variant="text" disabled={!count} onClick={() => change(cleared)}>Clear</Button></div>}
      >
        <div className={styles.filterGroups}>
          <ChoiceGroup label="Family" options={FAMILY_CHOICES.map((family) => [family, family])} value={filters.family} onChange={(family) => change({ family })} />
          <ChoiceGroup label="Season" options={SEASON_CHOICES} value={filters.season} onChange={(season) => change({ season })} />
          <ChoiceGroup label="Gender" options={GENDER_CHOICES} value={filters.gender} onChange={(gender) => change({ gender })} />
          <ChoiceGroup label="Minimum value rating" options={VALUE_CHOICES} value={filters.minimum_value} onChange={(minimum_value) => change({ minimum_value })} />
        </div>
      </Sheet>
    </PageScene>
  );
}

function ChoiceGroup({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string; onChange: (value: string) => void }) {
  return (
    <fieldset className={styles.group}>
      <legend className="at-label">{label}</legend>
      <div className={styles.chips}>
        {options.map(([option, text]) => <Chip key={option} variant="choice" pressed={value === option} onClick={() => onChange(value === option ? "" : option)}>{text}</Chip>)}
      </div>
    </fieldset>
  );
}

function ErrorLine({ message, onRetry, title }: { message: string; onRetry: () => void; title?: string }) {
  return (
    <section className={styles.error} role="alert">
      {title ? <h2 className="at-title">{title}</h2> : null}
      <p className="at-error">{message}</p>
      <Button variant="outline" onClick={onRetry}>Try again</Button>
    </section>
  );
}

function Grid({ children }: { children: { id: string; node: ReactNode }[] }) {
  return (
    <ul className={styles.grid}>
      {children.map(({ id, node }, index) => (
        <motion.li key={id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...motionTokens.settle, delay: (index % 25) * 0.02 }}>{node}</motion.li>
      ))}
    </ul>
  );
}

/** Loads the next page as the end comes near. The button does the same for anyone who gets there first. */
function Endless({ loading, error, onMore }: { loading: boolean; error: string | null; onMore: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => { more.current = onMore; }, [onMore]);
  useEffect(() => {
    // After a failure it waits to be asked.
    if (loading || error || !end.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); more.current(); } }, { rootMargin: "900px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [loading, error]);
  return (
    <div ref={end} className={styles.showMore}>
      <Button variant="outline" disabled={loading} onClick={onMore}>{loading ? "Loading…" : "Show more"}</Button>
      {error ? <p className="at-error" role="alert">{error}</p> : null}
    </div>
  );
}

function GridSkeleton() {
  return <div className={styles.grid} aria-hidden="true">{Array.from({ length: 12 }, (_, index) => <span key={index} className="at-skeleton" style={{ aspectRatio: "4 / 5" }} />)}</div>;
}

function LeadSkeleton() {
  return (
    <div className={styles.leadPick} aria-hidden="true">
      <div className={styles.leadCopy}>
        <span className="at-skeleton" style={{ width: 120, height: 14 }} />
        <span className="at-skeleton" style={{ width: "min(420px, 90%)", height: 72, marginTop: 12 }} />
        <span className="at-skeleton" style={{ width: "min(360px, 80%)", height: 44, marginTop: 16 }} />
      </div>
      <AlcoveSkeleton className={styles.alcove} />
    </div>
  );
}

export function DiscoverSkeleton() {
  return (
    <PageScene tall>
      <div className="at-page" aria-busy="true">
        <span className="sr-only" role="status">Finding recommendations</span>
        <h1 className={styles.title}>Discover</h1>
        <LeadSkeleton />
      </div>
    </PageScene>
  );
}
