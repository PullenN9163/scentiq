"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowDownUp, LayoutGrid, List, Plus, Search, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type SVGProps } from "react";
import { toast } from "sonner";

import { AccordStrip } from "@/components/atelier/accord-strip";
import { Button } from "@/components/atelier/button";
import { Chip } from "@/components/atelier/chip";
import { Ledge, LedgeSpot } from "@/components/atelier/ledge";
import { SegmentedControl } from "@/components/atelier/segmented-control";
import { Sheet } from "@/components/atelier/sheet";
import { AtelierEmpty } from "@/components/atelier/states";
import { PageScene } from "@/components/atmosphere/page-scene";
import { AddFragranceDialog } from "@/features/collection/add-fragrance-dialog";
import { BlendVial, stackMembers } from "@/features/blend/blend-vial";
import { useRegisterFragranceList } from "@/features/fragrance/fragrance-list-context";
import { itemForm } from "@/features/fragrance/item-form";
import { RateSheet } from "@/features/fragrance/rate-sheet";
import { WearLogSheet } from "@/features/fragrance/wear-log-sheet";
import { ACCORD_LABELS, accordFor, accordFromLabel, accordVars } from "@/lib/accord";
import { idleState } from "@/lib/action-state";
import { updateCollectionItem } from "@/lib/server/actions";
import type { CollectionItem, FragranceSummary, OwnershipType, WeightedSlice } from "@/types/api";
import type { SavedLayeringStack } from "@/types/layering";

import { DEFAULT_FILTERS, GROUP_LABELS, RESTING_DAYS, SORT_LABELS, accordsPresent, applyFilters, groupItems, segmentItems, shelfStats, type CollectionFilters, type GroupKey, type Segment, type SortKey } from "./collection-filters";
import styles from "./collection-atelier.module.css";
import { GridView, GroupedShelf, ListView, ShelfRows, type ItemActions } from "./shelf-views";
import { useShelfPrefs, type ShelfView } from "./use-shelf-prefs";

const FORMATS: [OwnershipType, string][] = [["bottle", "Bottle"], ["decant", "Decant"], ["sample", "Sample"]];

/** A bottle on a shelf, for the view switch. */
function ShelfIcon(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M3 20h18M8 20v-8.5A2.5 2.5 0 0 1 10.5 9h3a2.5 2.5 0 0 1 2.5 2.5V20M10.5 9V5h3v4" /></svg>;
}

const VIEWS: { value: ShelfView; name: string; icon: typeof ShelfIcon }[] = [
  { value: "shelf", name: "Shelf view", icon: ShelfIcon },
  { value: "grid", name: "Grid view", icon: LayoutGrid as typeof ShelfIcon },
  { value: "list", name: "List view", icon: List as typeof ShelfIcon },
];
const LAYOUTS = { shelf: ShelfRows, grid: GridView, list: ListView };

/**
 * The Collection: the member's bottles on a lit stone shelf, their wishlist and their blends.
 * Filtering, sorting and grouping happen here, over the whole fetched collection.
 */
export function CollectionAtelier({
  items,
  catalog,
  tasteAccords,
  saved,
  initialSegment = "shelf",
}: {
  items: CollectionItem[];
  catalog: FragranceSummary[];
  /** `insights.accords`; null or empty hides the taste strip. */
  tasteAccords: WeightedSlice[] | null;
  /** Saved blends; null when they could not be loaded. */
  saved: SavedLayeringStack[] | null;
  initialSegment?: Segment;
}) {
  const router = useRouter();
  const [segment, setSegment] = useState<Segment>(initialSegment);
  const [filters, setFilters] = useState<CollectionFilters>(DEFAULT_FILTERS);
  const [draftFormats, setDraftFormats] = useState<OwnershipType[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [wearItem, setWearItem] = useState<CollectionItem | null>(null);
  const [rateItem, setRateItem] = useState<CollectionItem | null>(null);
  const [prefs, setPrefs] = useShelfPrefs();
  const [now] = useState(() => Date.now());
  const [pending, startTransition] = useTransition();

  const owned = items.filter((item) => item.status === "owned");
  const wishlist = items.filter((item) => item.status === "wishlist");
  const base = segmentItems(items, segment, filters.finished);
  const groups = useMemo(() => groupItems(applyFilters(base, { ...filters, sort: prefs.sort }, now), prefs.group, now), [base, filters, prefs.sort, prefs.group, now]);
  const visible = groups.flatMap((group) => group.items);
  const stats = shelfStats(owned, now);
  const accordChoices = accordsPresent(segment === "wishlist" ? wishlist : owned);
  const filtered = filters.query.trim() !== "" || filters.accords.length > 0 || filters.formats.length > 0 || filters.resting;
  useRegisterFragranceList(segment === "blends" ? [] : visible.map((item) => item.fragrance.id));

  function changeSegment(next: Segment) {
    setSegment(next);
    setFilters(DEFAULT_FILTERS);
    const url = new URL(window.location.href);
    if (next === "shelf") url.searchParams.delete("segment"); else url.searchParams.set("segment", next);
    window.history.replaceState(window.history.state, "", url);
  }

  function toggleAccord(key: CollectionFilters["accords"][number]) {
    setFilters((current) => ({ ...current, accords: current.accords.includes(key) ? current.accords.filter((value) => value !== key) : [...current.accords, key] }));
  }

  function own(item: CollectionItem) {
    startTransition(async () => {
      const result = await updateCollectionItem(idleState, itemForm(item, { status: "owned" }));
      if (result.status === "error") { toast.error(result.message ?? "Could not move it to your shelf. Try again."); return; }
      toast.success("On your shelf");
      router.refresh();
    });
  }

  const actions: ItemActions = { wear: setWearItem, rate: setRateItem, own, pending };
  const clearFilters = () => setFilters(DEFAULT_FILTERS);
  const Layout = LAYOUTS[prefs.view];
  const listName = segment === "shelf" ? (filters.finished ? "Finished bottles" : "Your shelf") : "Your wishlist";

  return (
    <PageScene accord={tasteAccords?.length ? accordFromLabel(tasteAccords[0].label) : undefined}>
    <div className="at-page">
      <header className={styles.header}>
        <h1 className={styles.title}>Collection</h1>
        <SegmentedControl<Segment>
          label="Collection view"
          value={segment}
          onChange={changeSegment}
          segments={[
            { value: "shelf", label: "Shelf", count: owned.length },
            { value: "wishlist", label: "Wishlist", count: wishlist.length },
            { value: "blends", label: "Blends", count: saved?.length ?? 0 },
          ]}
        />
        <Button variant="outline" className={styles.add} onClick={() => setAddOpen(true)}><Plus aria-hidden="true" />Add fragrance</Button>
      </header>

      {segment === "shelf" && owned.length > 0 ? (
        <section className={styles.summary} aria-label="Your shelf in numbers">
          <dl className={styles.stats}>
            <div><dt>{stats.bottles === 1 ? "Fragrance" : "Fragrances"}</dt><dd>{stats.bottles}</dd><dd className="at-caption">from {stats.houses} {stats.houses === 1 ? "house" : "houses"}</dd></div>
            {stats.ml === null ? null : <div><dt>Left to wear</dt><dd>{stats.ml >= 1000 ? <>{(stats.ml / 1000).toFixed(1)}<small> L</small></> : <>{Math.round(stats.ml)}<small> ml</small></>}</dd><dd className="at-caption">{stats.measured < stats.bottles ? `in the ${stats.measured} with a level recorded` : "across the whole shelf"}</dd></div>}
            <div><dt>{stats.wears === 1 ? "Wear" : "Wears"}</dt><dd>{stats.wears}</dd><dd className="at-caption">{stats.favorite ? `${stats.favorite} the most` : "Log one to start"}</dd></div>
            {stats.wears > 0 ? <div><dt>Resting</dt><dd>{stats.resting}</dd><dd>{stats.resting ? <button type="button" className={styles.statButton} aria-pressed={filters.resting} onClick={() => setFilters((current) => ({ ...current, finished: false, resting: !current.resting }))}>{filters.resting ? "Show all" : <><span className={styles.long}>Not worn in {RESTING_DAYS} days</span><span className={styles.short}>Show</span></>}</button> : <span className="at-caption">All worn lately</span>}</dd></div> : null}
          </dl>
          {tasteAccords && tasteAccords.length > 0 ? (
            <div className={styles.taste}>
              <AccordStrip accords={tasteAccords} className={styles.tasteStrip} />
              <Link href="/insights" className={styles.tasteLink}>Your taste</Link>
            </div>
          ) : null}
        </section>
      ) : null}

      {segment !== "blends" ? (
        <>
          <div className={styles.toolbar}>
            <label className={styles.search}>
              <Search aria-hidden="true" />
              <span className="sr-only">Search {segment === "shelf" ? "your shelf" : "your wishlist"}</span>
              <input type="search" value={filters.query} placeholder="Search name or house" onChange={(event) => setFilters((current) => ({ ...current, query: event.target.value }))} />
            </label>
            <div className={styles.chips} role="group" aria-label="Filter by accord">
              {accordChoices.map((key) => <Chip key={key} variant="choice" pressed={filters.accords.includes(key)} onClick={() => toggleAccord(key)}>{ACCORD_LABELS[key]}</Chip>)}
              {segment === "shelf" ? <Chip variant="choice" pressed={filters.finished} onClick={() => setFilters((current) => ({ ...current, finished: !current.finished }))}>Finished</Chip> : null}
            </div>
            <div className={styles.toolbarEnd}>
              <Button variant="soft" size="sm" onClick={() => { setDraftFormats(filters.formats); setFiltersOpen(true); }}>
                <SlidersHorizontal aria-hidden="true" /><span className={styles.filterLabel}>Filters</span>{filters.formats.length ? <span>{filters.formats.length}</span> : null}
              </Button>
              <DropdownMenu.Root modal={false}>
                <DropdownMenu.Trigger asChild>
                  <Button variant="soft" size="sm" aria-label={`Arrange. Sorted by ${SORT_LABELS[prefs.sort]}${prefs.group === "none" ? "" : `, grouped by ${GROUP_LABELS[prefs.group]}`}`}><ArrowDownUp aria-hidden="true" /><span className={styles.sortLabel}>{SORT_LABELS[prefs.sort]}</span></Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className={styles.menu} align="end" sideOffset={6} collisionPadding={16}>
                    <DropdownMenu.Label className={styles.menuLabel}>Sort by</DropdownMenu.Label>
                    <DropdownMenu.RadioGroup value={prefs.sort} onValueChange={(value) => setPrefs({ sort: value as SortKey })}>
                      {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => <DropdownMenu.RadioItem key={key} value={key} className={styles.menuItem}>{SORT_LABELS[key]}</DropdownMenu.RadioItem>)}
                    </DropdownMenu.RadioGroup>
                    <DropdownMenu.Label className={styles.menuLabel}>Group by</DropdownMenu.Label>
                    <DropdownMenu.RadioGroup value={prefs.group} onValueChange={(value) => setPrefs({ group: value as GroupKey })}>
                      {(Object.keys(GROUP_LABELS) as GroupKey[]).map((key) => <DropdownMenu.RadioItem key={key} value={key} className={styles.menuItem}>{GROUP_LABELS[key]}</DropdownMenu.RadioItem>)}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              <div className={styles.views} role="group" aria-label="Layout">
                {VIEWS.map(({ value, name, icon: Icon }) => <button key={value} type="button" aria-label={name} title={name} aria-pressed={prefs.view === value} onClick={() => setPrefs({ view: value })}><Icon aria-hidden="true" /></button>)}
              </div>
            </div>
          </div>

          {base.length === 0 && !filtered ? (
            segment === "shelf" ? (
              filters.finished
                ? <AtelierEmpty art title="Nothing finished yet">Bottles you mark finished or sold appear here with their history.</AtelierEmpty>
                : <AtelierEmpty art title="Your shelf starts here" action={<Button variant="outline" onClick={() => setAddOpen(true)}>Add fragrance</Button>}>Add a bottle, decant or sample and ScentIQ can start planning around it.</AtelierEmpty>
            ) : (
              <AtelierEmpty art title="Nothing on your wishlist" action={<Link className="at-link" href="/discover">Find something in Discover</Link>}>Save fragrances you want to try and they collect here.</AtelierEmpty>
            )
          ) : visible.length === 0 ? (
            <AtelierEmpty title="Nothing matches" action={<Button variant="text" onClick={clearFilters}>Clear filters</Button>}>Try fewer filters or another search.</AtelierEmpty>
          ) : (
            <div className={styles.groups}>
              {prefs.view === "shelf" && prefs.group !== "none" ? <GroupedShelf groups={groups} actions={actions} /> : groups.map((group) => group.label ? (
                <section key={`${prefs.view}-${group.key}`} aria-labelledby={`group-${group.key}`}>
                  <h2 id={`group-${group.key}`} className={styles.groupTitle}>{group.label} <span>{group.items.length}</span></h2>
                  <Layout items={group.items} label={group.label} actions={actions} now={now} />
                </section>
              ) : <Layout key={prefs.view} items={group.items} label={listName} actions={actions} now={now} />)}
            </div>
          )}
        </>
      ) : saved === null ? (
        <AtelierEmpty title="Your blends did not load">Saved blends are unavailable right now. Your shelf is unaffected; try again shortly.</AtelierEmpty>
      ) : (
        <div className={styles.blends}>
          <Ledge label="Your blends" className={styles.blendLedge}>
            <LedgeSpot index={0}>
              <Link href="/layering" className={styles.newBlend}>
                <span className={styles.newBlendTile} aria-hidden="true"><Plus /></span>
                <span className="at-card-title">New blend</span>
              </Link>
            </LedgeSpot>
            {saved.map((stack, index) => <LedgeSpot key={stack.id} index={index + 1} style={accordVars(accordFor(stackMembers(stack)[0].fragrance))}><BlendVial stack={stack} standing /></LedgeSpot>)}
          </Ledge>
          {saved.length === 0 ? <AtelierEmpty title="No blends yet" action={<Button asChild variant="outline"><Link href="/layering">Start a blend</Link></Button>}>Pour two or three bottles together in Blend and save the ones you like.</AtelierEmpty> : null}
        </div>
      )}

      <AddFragranceDialog variant="sheet" open={addOpen} onOpenChange={setAddOpen} catalog={catalog} ownedFragranceIds={items.map((item) => item.fragrance.id)} />
      {wearItem ? <WearLogSheet itemId={wearItem.id} fragranceName={wearItem.fragrance.name} open onOpenChange={(open) => { if (!open) setWearItem(null); }} /> : null}
      {rateItem ? <RateSheet key={rateItem.id} item={rateItem} open onOpenChange={(open) => { if (!open) setRateItem(null); }} /> : null}
      <Sheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filters"
        footer={<div className={styles.sheetActions}><Button onClick={() => { setFilters((current) => ({ ...current, formats: draftFormats })); setFiltersOpen(false); }}>Apply</Button><Button variant="text" onClick={() => setDraftFormats([])}>Clear</Button></div>}
      >
        <fieldset className={styles.group}>
          <legend className="at-label">Format</legend>
          <div className={styles.chips}>
            {FORMATS.map(([value, label]) => <Chip key={value} variant="choice" pressed={draftFormats.includes(value)} onClick={() => setDraftFormats((current) => current.includes(value) ? current.filter((format) => format !== value) : [...current, value])}>{label}</Chip>)}
          </div>
        </fieldset>
      </Sheet>
    </div>
    </PageScene>
  );
}

export function CollectionSkeleton() {
  return (
    <PageScene>
    <div className="at-page" aria-busy="true">
      <span className="sr-only" role="status">Loading your collection</span>
      <span className="at-skeleton" style={{ width: 220, height: 48, marginBottom: 24 }} />
      <span className="at-skeleton" style={{ width: "100%", height: 92, marginBottom: 40 }} />
      <Ledge label="Your shelf">
        {Array.from({ length: 12 }, (_, index) => (
          <LedgeSpot key={index} index={index}>
            <span className={styles.skeletonStand} aria-hidden="true"><span className="at-skeleton" style={{ width: 88, height: 132 + (index % 3) * 22 }} /></span>
            <span className="at-skeleton" aria-hidden="true" style={{ width: "60%", height: 14, margin: "0 auto" }} />
          </LedgeSpot>
        ))}
      </Ledge>
    </div>
    </PageScene>
  );
}
