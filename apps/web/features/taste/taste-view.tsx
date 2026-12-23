"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";

import { stripSegments } from "@/components/atelier/accord-strip";
import { Button } from "@/components/atelier/button";
import { FragranceCard } from "@/components/atelier/fragrance-card";
import { FragranceRow } from "@/components/atelier/fragrance-row";
import { Ledge, LedgeSpot, LedgeStand } from "@/components/atelier/ledge";
import { plateFragrance } from "@/components/atelier/plate-fragrance";
import { Rail } from "@/components/atelier/rail";
import { Sheet } from "@/components/atelier/sheet";
import { StandingBottle } from "@/components/atelier/standing-bottle";
import { AtelierEmptyPage } from "@/components/atelier/states";
import { PageScene } from "@/components/atmosphere/page-scene";
import { useRegisterFragranceList } from "@/features/fragrance/fragrance-list-context";
import { WearLogSheet } from "@/features/fragrance/wear-log-sheet";
import { DaySpot } from "@/features/today/day-spot";
import { accordFor, accordFromLabel, accordVars } from "@/lib/accord";
import { cn } from "@/lib/utils";
import type { CollectionInsights, CollectionItem, OwnedInsightEntry } from "@/types/api";

import { AccordRing, segmentColor } from "./accord-ring";
import { byFragranceId, money, notWornLine, seasonGapSentence, sharedWords, tasteCaption, tasteStatement, thinnestSeason } from "./taste-copy";
import styles from "./taste.module.css";

const METHOD = "Each share is the share of recorded accord occurrences across the fragrances you own, not the percentage of bottles. A fragrance with several recorded accords counts toward each of them.";

/** "Your taste" (the /insights route) with the Atelier flag on. */
export function TasteView({ insights, collection }: { insights: CollectionInsights; collection: CollectionItem[] }) {
  const items = byFragranceId(collection);
  const segments = stripSegments(insights.accords);
  const [selected, setSelected] = useState(0);
  const [accordSheet, setAccordSheet] = useState<number | null>(null);
  const [methodOpen, setMethodOpen] = useState(false);
  const [wearItem, setWearItem] = useState<CollectionItem | null>(null);
  const statement = tasteStatement(insights.accords);
  const overlooked = (insights.neglected?.length ? insights.neglected : insights.least_worn ?? []).slice(0, 6);
  useRegisterFragranceList(overlooked.map((entry) => entry.fragrance_id));

  if (insights.total_items === 0) {
    return <AtelierEmptyPage title="Your shelf starts here" action={<Button asChild variant="outline"><Link href="/collection">Add fragrance</Link></Button>}>Add what you own and ScentIQ can describe your taste.</AtelierEmptyPage>;
  }
  if (insights.unclassified_items >= insights.total_items || segments.length === 0) {
    return <AtelierEmptyPage title="ScentIQ needs a few more details about your fragrances." action={<Link className="at-link" href="/collection">Open Collection</Link>}>Fragrances with recorded accords appear here as your taste profile.</AtelierEmptyPage>;
  }

  const owned = collection.filter((item) => item.status === "owned");
  const sheetSegment = accordSheet !== null ? segments[accordSheet] : null;
  const topKeys = new Set(segments.filter((segment) => segment.key !== "other").map((segment) => segment.key));
  const sheetItems = sheetSegment ? owned.filter((item) => (sheetSegment.key === "other" ? !topKeys.has(accordFor(item.fragrance)) : accordFor(item.fragrance) === sheetSegment.key)) : [];
  const noWears = insights.total_wears === 0;
  const reached = insights.most_worn.slice(0, 6);
  const lead = segments[0].key === "other" ? "neutral" : segments[0].key;
  const fullest = Math.max(1, ...insights.seasons.map((season) => season.count));
  const thin = thinnestSeason(insights.seasons);
  const gaps = seasonGapSentence(insights.season_gaps);
  const pairs = (insights.redundancy_pairs ?? []).slice(0, 2);
  const costs = insights.priced_items > 0 ? (insights.cost_per_wear ?? []).filter((entry) => entry.cost_per_wear) : [];

  return (
    <PageScene accord={lead} tall>
    <div className="at-page">
      <section className={styles.hero} aria-label="Accord profile">
        <header className={styles.words}>
          <p className={styles.eyebrow}>Your taste</p>
          <h1 className={styles.statement}>{statement}</h1>
          <p className={styles.caption}>{tasteCaption(insights)}</p>
        </header>
        <AccordRing segments={segments} selected={selected} onSelect={setSelected} onOpen={setAccordSheet} />
        <div className={styles.legendBlock}>
          <ul className={styles.legend}>
            {segments.map((segment, index) => (
              <li key={segment.label}>
                <button
                  type="button"
                  className={cn(styles.legendRow, index === selected && styles.legendSelected)}
                  aria-pressed={index === selected}
                  onPointerEnter={() => setSelected(index)}
                  onFocus={() => setSelected(index)}
                  onClick={() => { setSelected(index); setAccordSheet(index); }}
                >
                  <i style={{ background: segmentColor(segment.key) }} aria-hidden="true" />
                  <span>{segment.label}</span>{" "}
                  <span className="at-tabular">{Math.round(segment.share * 100)}%</span>
                </button>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="text" className={styles.method} onClick={() => setMethodOpen(true)}>How this is counted</Button>
        </div>
      </section>

      {noWears ? (
        <p className={styles.noWears}>Wear a few fragrances and your habits appear here.</p>
      ) : reached.length > 0 ? (
        <section aria-labelledby="reach-for" className={styles.section}>
          <h2 id="reach-for" className={styles.subhead}>What you reach for</h2>
          <Ledge as="ol" label="Most worn first" signed days={Math.max(reached.length, 3)}>
            {reached.map((entry, index) => {
              const fragrance = items.get(entry.fragrance_id)?.fragrance;
              const pictured = fragrance ?? { id: entry.fragrance_id, name: entry.fragrance_name, brand: { name: entry.brand_name }, image_url: null, top_accords: [] };
              return (
                <LedgeSpot key={entry.collection_item_id} index={index} style={accordVars(accordFor(pictured))}>
                  <Link href={`/collection/${entry.fragrance_id}`} className={styles.reached}>
                    <DaySpot day={`${entry.wear_count} ${entry.wear_count === 1 ? "wear" : "wears"}`} fragrance={pictured} detail={entry.brand_name} />
                  </Link>
                </LedgeSpot>
              );
            })}
          </Ledge>
        </section>
      ) : null}

      {!noWears && overlooked.length > 0 ? (
        <Rail title="Overlooked" className={styles.section}>
          {overlooked.map((entry: OwnedInsightEntry) => {
            const item = items.get(entry.fragrance_id);
            const fragrance = item?.fragrance;
            return (
              <li key={entry.collection_item_id}>
                <FragranceCard
                  fragrance={fragrance ? plateFragrance(fragrance) : { id: entry.fragrance_id, name: entry.fragrance_name, brand: entry.brand_name, imageUrl: null }}
                  accord={fragrance ? accordFor(fragrance) : "neutral"}
                  href={`/collection/${entry.fragrance_id}`}
                  caption={notWornLine(entry.last_worn_at)}
                  actions={item ? [{ label: "Wear it", onSelect: () => setWearItem(item) }] : []}
                />
              </li>
            );
          })}
        </Rail>
      ) : null}

      {!noWears && (insights.seasons.length > 0 || pairs.length > 0) ? (
        <div className={styles.pair}>
          {insights.seasons.length > 0 ? (
            <section aria-labelledby="seasons" style={accordVars(lead)}>
              <h2 id="seasons" className={styles.subhead}>Season coverage</h2>
              <dl className={styles.seasons}>
                {insights.seasons.map((season, index) => (
                  <div key={season.label} className={cn(season.label === thin && styles.thin)} title={`${season.label}: ${season.count} of your fragrances suit it`} style={{ "--share": season.count / fullest, "--i": index } as CSSProperties}>
                    <dt>{season.label}{season.label === thin ? <span> thin</span> : null}</dt>
                    <dd>{season.count}</dd>
                  </div>
                ))}
              </dl>
              {gaps ? <p className={styles.caption}>{gaps}</p> : null}
            </section>
          ) : null}
          {pairs.length > 0 ? (
            <section aria-labelledby="alike">
              <h2 id="alike" className={styles.subhead}>These two smell alike</h2>
              <div className={styles.alikes}>
                {pairs.map((pair) => {
                  const two = [[pair.first_id, pair.first_name], [pair.second_id, pair.second_name]].map(([id, name]) => {
                    const fragrance = items.get(id)?.fragrance;
                    return { id, name, fragrance: fragrance ? plateFragrance(fragrance) : { id, name, brand: "", imageUrl: null }, accord: fragrance ? accordFor(fragrance) : "neutral" as const };
                  });
                  return (
                    <div key={`${pair.first_id}-${pair.second_id}`} className={styles.alike}>
                      <span className={styles.alikeStage} aria-hidden="true" style={{ "--one": `var(--accord-${two[0].accord}-field)`, "--two": `var(--accord-${two[1].accord}-field)` } as CSSProperties}>
                        {two.map((one) => <StandingBottle key={one.id} fragrance={one.fragrance} accord={one.accord} />)}
                      </span>
                      <span className={styles.alikeText}>
                        <b className="at-card-title">{pair.first_name}</b>
                        <span className={styles.caption}>and {pair.second_name} {sharedWords(pair.shared_accords)}</span>
                      </span>
                      <span className={styles.overlap}>{Math.round(pair.overlap * 100)}% overlap</span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {!noWears && costs.length > 0 ? (
        <section className={styles.section} aria-labelledby="cost">
          <div className={styles.sectionHead}><h2 id="cost" className={styles.subhead}>Cost per wear</h2><span className={styles.caption}>Priced bottles only</span></div>
          <div className={styles.costs}>
            {costs.slice(0, 6).map((entry) => {
              const item = items.get(entry.fragrance_id);
              const price = money(item?.purchase_price);
              return (
                <FragranceRow
                  key={entry.collection_item_id}
                  className={styles.costRow}
                  fragrance={item ? plateFragrance(item.fragrance) : { id: entry.fragrance_id, name: entry.fragrance_name, brand: entry.brand_name, imageUrl: null }}
                  accord={item ? accordFor(item.fragrance) : accordFromLabel(null)}
                  caption={[price, `${entry.wear_count} ${entry.wear_count === 1 ? "wear" : "wears"}`].filter(Boolean).join(" · ")}
                  href={`/collection/${entry.fragrance_id}`}
                  trailing={<span className="at-tabular">{money(entry.cost_per_wear)} a wear</span>}
                />
              );
            })}
          </div>
        </section>
      ) : null}

      <Sheet open={sheetSegment !== null} onOpenChange={(open) => { if (!open) setAccordSheet(null); }} title={sheetSegment ? `${sheetSegment.label} on your shelf` : "Accord"}>
        {sheetItems.length > 0 ? (
          <div className={styles.sheetList}>
            {sheetItems.map((item) => <FragranceRow key={item.id} fragrance={plateFragrance(item.fragrance)} accord={accordFor(item.fragrance)} caption={item.fragrance.brand.name} href={`/collection/${item.fragrance.id}`} className={styles.costRow} />)}
          </div>
        ) : <p className="at-caption">No owned fragrance leads with this accord.</p>}
      </Sheet>
      <Sheet open={methodOpen} onOpenChange={setMethodOpen} title="How this is counted"><p className="at-body">{METHOD}</p></Sheet>
      {wearItem ? <WearLogSheet itemId={wearItem.id} fragranceName={wearItem.fragrance.name} open onOpenChange={(open) => { if (!open) setWearItem(null); }} /> : null}
    </div>
    </PageScene>
  );
}

export function TasteSkeleton() {
  return (
    <PageScene tall>
    <div className="at-page" aria-busy="true">
      <span className="sr-only" role="status">Reading your taste</span>
      <div className={styles.hero} aria-hidden="true">
        <div className={styles.words}><span className="at-skeleton" style={{ width: "92%", height: 72 }} /><span className="at-skeleton" style={{ width: "64%", height: 72, marginTop: 12 }} /></div>
        <div className={styles.ring}><span className={cn("at-skeleton", styles.ringSkeleton)} /></div>
        <div className={styles.legendBlock}>{[0, 1, 2, 3].map((index) => <span key={index} className="at-skeleton" style={{ height: 40 }} />)}</div>
      </div>
      <div className={styles.section} aria-hidden="true">
        <Ledge as="div" signed days={5}>{Array.from({ length: 5 }, (_, index) => <LedgeSpot as="div" key={index} index={index}><LedgeStand><span className="at-skeleton" style={{ width: 72, height: 130 }} /></LedgeStand></LedgeSpot>)}</Ledge>
      </div>
    </div>
    </PageScene>
  );
}
