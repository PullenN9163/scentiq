// App screens filled with the sample shelf from the public page. Captured by scripts/renders/screens.mjs.
import type {ReactNode} from "react";
import {CollectionAtelier} from "@/features/collection-atelier/collection-atelier";
import {DiscoverAtelier} from "@/features/discover-atelier/discover-atelier";
import {rankShelf, readBlend, type DemoContext, type DemoPick} from "@/features/landing/demo-scoring";
import {DEMO_SHELF, demoAccord, packImage, type DemoFragrance} from "@/features/landing/demo-shelf";
import {TasteView} from "@/features/taste/taste-view";
import {WeekView} from "@/features/week-atelier/week-view";
import {ACCORD_LABELS, accordFromLabel} from "@/lib/accord";
import type {CalendarResult} from "@/lib/calendar";
import {collectionInsights} from "@/test/catalog-fixtures";
import type {CollectionItem, FragranceSummary, Occasion} from "@/types/api";
import type {WearRecommendation} from "@/types/wear-intelligence";

const MONDAY = "2026-11-16";
const title = (text: string) => text.replace(/\b\w/g, letter => letter.toUpperCase());
const idFor = (index: number) => `d0000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const day = (offset: number) => { const value = new Date(`${MONDAY}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + offset); return value.toISOString().slice(0, 10); };

export function demoSummaries(base: FragranceSummary): FragranceSummary[] {
  return DEMO_SHELF.map((fragrance, index) => ({...base, id: idFor(index), name: fragrance.name, release_year: fragrance.year, brand: {...base.brand, id: `house-${index}`, name: fragrance.house}, top_accords: fragrance.accords.slice(0, 3).map(title), olfactory_family: title(fragrance.accords[0]), rating_average: fragrance.communityRating, projection_level: fragrance.projection, image_url: packImage(fragrance.slug)}));
}

const owned = (shelf: FragranceSummary[]): CollectionItem[] => shelf.map((fragrance, index) => ({id: `demo-${index}`, fragrance, ownership_type: "bottle", status: "owned", bottle_size_ml: 100, remaining_ml: [62, 80, 41, 70, 35, 58, 74, 22, 66, 90, 48, 53][index], user_rating: DEMO_SHELF[index].sample.rating, purchase_price: "120", purchase_date: null, custom_longevity: null, custom_projection: null}));

export function demoView(view: string, base: FragranceSummary): ReactNode {
  const shelf = demoSummaries(base);
  const of = (fragrance: DemoFragrance) => shelf[DEMO_SHELF.indexOf(fragrance)];
  if (view === "week-atelier") return week(of);
  if (view === "insights-atelier") return taste(shelf);
  const accords = new Map<string, number>();
  for (const fragrance of DEMO_SHELF) { const label = ACCORD_LABELS[demoAccord(fragrance)]; accords.set(label, (accords.get(label) ?? 0) + 1); }
  const shares = [...accords].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({label, count, share: count / DEMO_SHELF.length}));
  if (view === "discover-atelier") {
    const order = [5, 1, 9, 6, 11, 7, 0];
    return <DiscoverAtelier results={order.map((position, index) => ({fragrance: shelf[position], taste_match: .8 - index * .07, collection_expansion: .5 + index * .05, redundancy_risk: .2, score: .8, reasons: index === 0 ? ["Adds a green, sunlit side to a shelf that leans amber"] : []}))} wishlistIds={[shelf[9].id]} query="" catalogResults={[]}/>;
  }
  return <CollectionAtelier items={owned(shelf)} catalog={shelf} tasteAccords={shares.slice(0, 5)} saved={[]} initialSegment="shelf"/>;
}

function week(of: (fragrance: DemoFragrance) => FragranceSummary) {
  const plans: [DemoContext, "cloudy" | "clear" | "rain" | "partly_cloudy"][] = [
    [{celsius: 7, occasion: "work", daypart: "day"}, "cloudy"], [{celsius: 5, occasion: "dinner", daypart: "night"}, "clear"], [{celsius: 9, occasion: "work", daypart: "day"}, "rain"],
    [{celsius: 12, occasion: "casual", daypart: "day"}, "partly_cloudy"], [{celsius: 6, occasion: "date", daypart: "night"}, "clear"], [{celsius: 14, occasion: "casual", daypart: "day"}, "clear"], [{celsius: 11, occasion: "casual", daypart: "day"}, "rain"],
  ];
  const used = new Set<string>();
  const recommendations = plans.map(([context], offset): WearRecommendation => {
    const ranked = rankShelf(DEMO_SHELF, context).filter(pick => !used.has(pick.fragrance.slug));
    const [best, ...rest] = ranked;
    used.add(best.fragrance.slug);
    const candidate = (pick: DemoPick) => ({fragrance: of(pick.fragrance), score: pick.score, evidence_coverage: .8, recommended_sprays: pick.sprays, score_components: {}, reasons: pick.reasons.map(reason => reason.replace(/\.$/, "")), warnings: []});
    return {id: `demo-${offset}`, context_key: `day:${day(offset)}`, recommended_for: `${day(offset)}T12:00:00Z`, generation_mode: "baseline", options_exhausted: false, remaining_options: 3, algorithm_version: "wear-v2",
      context: {context_key: `day:${day(offset)}`, recommended_for: `${day(offset)}T12:00:00Z`, local_date: day(offset), timezone: "America/New_York", daypart: context.daypart, season: "fall", occasion: context.occasion as Occasion, high_celsius: context.celsius, condition: plans[offset][1], source: "day", weather_resolution: "daily", weather_stale: false} as WearRecommendation["context"],
      ...candidate(best), alternatives: rest.slice(0, 2).map(candidate), decision: null};
  });
  const event = (id: string, name: string, hour: number, occasion: Occasion, offset: number) => ({id, title: name, starts_at: `${day(offset)}T${String(hour + 5).padStart(2, "0")}:00:00Z`, ends_at: `${day(offset)}T${String(hour + 6).padStart(2, "0")}:00:00Z`, is_all_day: false, location_label: null, occasion, formality: null, is_hidden: false, calendar_name: "Personal", provider: "google" as const});
  const calendar: CalendarResult = {status: "ok", needsReconnect: false, events: [event("a", "Team standup", 9, "work", 0), event("b", "Budget review", 14, "work", 0), event("c", "Dinner with Priya", 18, "dinner", 1), event("d", "Client visit", 10, "work", 2), event("e", "Date night", 18, "date", 4)]};
  const forecast = plans.map(([context, condition], offset) => ({date: day(offset), condition, high_celsius: context.celsius, low_celsius: context.celsius - 6, precipitation_probability: .2, humidity: null}));
  return <WeekView plan={{local_date: MONDAY, timezone: "America/New_York", gaps: [], recommendations}} calendar={calendar} forecast={forecast} location="Philadelphia" timeZone="America/New_York" unit="fahrenheit" emptyCollection={false}/>;
}

function taste(shelf: FragranceSummary[]) {
  const wears = DEMO_SHELF.map(fragrance => Object.values(fragrance.sample.occasions).length * 4 + fragrance.sample.wearsLast30Days * 5);
  const entry = (index: number) => ({collection_item_id: `demo-${index}`, fragrance_id: shelf[index].id, fragrance_name: shelf[index].name, brand_name: shelf[index].brand.name, wear_count: wears[index], last_worn_at: new Date(Date.now() - DEMO_SHELF[index].sample.daysSinceWear * 864e5).toISOString(), user_rating: DEMO_SHELF[index].sample.rating, cost_per_wear: (120 / Math.max(1, wears[index])).toFixed(2)});
  const order = DEMO_SHELF.map((_, index) => index);
  const counts = new Map<string, number>();
  for (const fragrance of DEMO_SHELF) for (const family of new Set(fragrance.accords.map(accordFromLabel))) if (family !== "neutral") counts.set(ACCORD_LABELS[family], (counts.get(ACCORD_LABELS[family]) ?? 0) + 1);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const pair = [2, 3] as const;
  const seasons = (["spring", "summer", "fall", "winter"] as const).map(season => ({label: title(season), count: DEMO_SHELF.filter(fragrance => fragrance.seasons[season] >= .75).length, share: 0}));
  const insights = collectionInsights({
    total_items: 12, owned_items: 12, total_wears: wears.reduce((sum, count) => sum + count, 0), wears_last_30_days: DEMO_SHELF.reduce((sum, fragrance) => sum + fragrance.sample.wearsLast30Days, 0), distinct_fragrances_worn: 12, priced_items: 12, unclassified_items: 0,
    accords: [...counts].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({label, count, share: count / total})),
    most_worn: [...order].sort((a, b) => wears[b] - wears[a]).slice(0, 4).map(entry),
    neglected: [...order].sort((a, b) => DEMO_SHELF[b].sample.daysSinceWear - DEMO_SHELF[a].sample.daysSinceWear).slice(0, 5).map(entry),
    seasons, season_gaps: [],
    redundancy_pairs: [{first_id: shelf[pair[0]].id, first_name: shelf[pair[0]].name, second_id: shelf[pair[1]].id, second_name: shelf[pair[1]].name, overlap: .71, shared_accords: readBlend(DEMO_SHELF[pair[0]], DEMO_SHELF[pair[1]]).shared.slice(0, 2)}],
    cost_per_wear: [...order].sort((a, b) => wears[b] - wears[a]).slice(0, 4).map(entry),
  });
  return <TasteView insights={insights} collection={owned(shelf)}/>;
}
