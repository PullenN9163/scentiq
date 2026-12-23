import { fragranceMatcher } from "@/lib/fragrance-match";
import { ACCORD_KEYS, ACCORD_LABELS, accordFor, type AccordKey } from "@/lib/accord";
import type { CollectionItem, OwnershipType } from "@/types/api";

export type Segment = "shelf" | "wishlist" | "blends";
export type SortKey = "rating" | "recent" | "most" | "left" | "name" | "house";
export type GroupKey = "none" | "accord" | "house" | "season" | "worn";

/** Not worn for this long, a bottle counts as resting. The same span Your taste uses. */
export const RESTING_DAYS = 30;

export const SORT_LABELS: Record<SortKey, string> = {
  rating: "Highest rated",
  recent: "Last worn",
  most: "Most worn",
  left: "Least left",
  name: "A to Z",
  house: "House",
};

export const GROUP_LABELS: Record<GroupKey, string> = {
  none: "No groups",
  accord: "Accord",
  house: "House",
  season: "Best season",
  worn: "Last worn",
};

export type CollectionFilters = {
  query: string;
  accords: AccordKey[];
  finished: boolean;
  formats: OwnershipType[];
  /** Only bottles that have not been worn lately. */
  resting: boolean;
  sort: SortKey;
};

export const DEFAULT_FILTERS: CollectionFilters = { query: "", accords: [], finished: false, formats: [], resting: false, sort: "rating" };

export function isRetired(item: Pick<CollectionItem, "status">): boolean {
  return item.status === "finished" || item.status === "sold";
}

/** Items for a segment before filtering: owned on the shelf (retired only under Finished), wishlist on Wishlist. */
export function segmentItems(items: readonly CollectionItem[], segment: Segment, finished = false): CollectionItem[] {
  if (segment === "wishlist") return items.filter((item) => item.status === "wishlist");
  if (segment === "shelf") return items.filter((item) => (finished ? isRetired(item) : item.status === "owned"));
  return [];
}

/** Share of the bottle left, or null when the sizes are not recorded. */
export function fractionLeft(item: Pick<CollectionItem, "remaining_ml" | "bottle_size_ml">): number | null {
  if (item.remaining_ml === null || !item.bottle_size_ml) return null;
  return Math.min(1, item.remaining_ml / item.bottle_size_ml);
}

/** "70 of 100 ml left", as much of it as was recorded. */
export function amountLeft(item: Pick<CollectionItem, "remaining_ml" | "bottle_size_ml">): string | null {
  if (item.remaining_ml === null) return null;
  const amount = (ml: number) => String(Math.round(ml * 10) / 10);
  return item.bottle_size_ml ? `${amount(item.remaining_ml)} of ${amount(item.bottle_size_ml)} ml left` : `${amount(item.remaining_ml)} ml left`;
}

const DAY_MS = 864e5;

/** Whole days since it was last worn, or null when it never was. */
export function daysSinceWorn(item: Pick<CollectionItem, "last_worn_at">, now: number): number | null {
  return item.last_worn_at ? Math.max(0, Math.floor((now - new Date(item.last_worn_at).getTime()) / DAY_MS)) : null;
}

export function isResting(item: Pick<CollectionItem, "last_worn_at">, now: number): boolean {
  return (daysSinceWorn(item, now) ?? Infinity) >= RESTING_DAYS;
}

/** "Worn today", "Worn 9 days ago", "Not worn yet". */
export function wornLine(item: Pick<CollectionItem, "last_worn_at">, now: number): string {
  const days = daysSinceWorn(item, now);
  if (days === null) return "Not worn yet";
  if (days === 0) return "Worn today";
  if (days < 14) return `Worn ${days} ${days === 1 ? "day" : "days"} ago`;
  if (days < 60) return `Worn ${Math.floor(days / 7)} weeks ago`;
  return days < 730 ? `Worn ${Math.floor(days / 30.4)} months ago` : `Worn ${Math.floor(days / 365)} years ago`;
}

/** "Nearly empty" at 10% or less, "Finished" when retired, otherwise nothing. */
export function statusLine(item: CollectionItem): string | null {
  if (isRetired(item)) return "Finished";
  const left = fractionLeft(item);
  return left !== null && left <= 0.1 ? "Nearly empty" : null;
}

/** Accord families present on the shelf, in the canonical order. */
export function accordsPresent(items: readonly CollectionItem[]): AccordKey[] {
  const present = new Set(items.map((item) => accordFor(item.fragrance)));
  return ACCORD_KEYS.filter((key) => key !== "neutral" && present.has(key));
}

function compareSort(sort: SortKey) {
  return (a: CollectionItem, b: CollectionItem): number => {
    if (sort === "name") return a.fragrance.name.localeCompare(b.fragrance.name);
    if (sort === "house") return a.fragrance.brand.name.localeCompare(b.fragrance.brand.name) || a.fragrance.name.localeCompare(b.fragrance.name);
    if (sort === "left") {
      const left = (item: CollectionItem) => fractionLeft(item) ?? Number.POSITIVE_INFINITY;
      return left(a) - left(b) || a.fragrance.name.localeCompare(b.fragrance.name);
    }
    if (sort === "recent") return (b.last_worn_at ?? "").localeCompare(a.last_worn_at ?? "") || a.fragrance.name.localeCompare(b.fragrance.name);
    if (sort === "most") return (b.wear_count ?? 0) - (a.wear_count ?? 0) || a.fragrance.name.localeCompare(b.fragrance.name);
    // Highest rated; unrated items sort last rather than as zero.
    return (b.user_rating ?? -1) - (a.user_rating ?? -1) || a.fragrance.name.localeCompare(b.fragrance.name);
  };
}

/** Client-side search (name and house), accord chips (any of), format, then sort. */
export function applyFilters(items: readonly CollectionItem[], filters: CollectionFilters, now = Date.now()): CollectionItem[] {
  const matches = fragranceMatcher(filters.query);
  return items
    .filter((item) => {
      if (!matches(item.fragrance)) return false;
      if (filters.accords.length > 0 && !filters.accords.includes(accordFor(item.fragrance))) return false;
      if (filters.formats.length > 0 && !filters.formats.includes(item.ownership_type)) return false;
      return !filters.resting || isResting(item, now);
    })
    .sort(compareSort(filters.sort));
}

export type ItemGroup = { key: string; label: string; items: CollectionItem[] };

const SEASONS = { spring: "Best in spring", summer: "Best in summer", fall: "Best in fall", winter: "Best in winter" } as const;
const WORN: [number, string][] = [[7, "Worn this week"], [30, "Worn this month"], [90, "Worn in the last three months"], [Infinity, "Longer ago"]];

/** Splits sorted items into labeled groups, keeping the order inside each. Empty groups are left out. */
export function groupItems(items: readonly CollectionItem[], group: GroupKey, now = Date.now()): ItemGroup[] {
  if (group === "none") return items.length ? [{ key: "all", label: "", items: [...items] }] : [];
  const place = (item: CollectionItem): { key: string; label: string; order: number | string } => {
    if (group === "accord") {
      const accord = accordFor(item.fragrance);
      return { key: accord, label: accord === "neutral" ? "Accords not recorded" : ACCORD_LABELS[accord], order: accord === "neutral" ? 99 : ACCORD_KEYS.indexOf(accord) };
    }
    if (group === "house") return { key: item.fragrance.brand.id, label: item.fragrance.brand.name, order: item.fragrance.brand.name };
    if (group === "season") {
      const season = item.best_season;
      return season ? { key: season, label: SEASONS[season], order: Object.keys(SEASONS).indexOf(season) } : { key: "unknown", label: "Season not recorded", order: 9 };
    }
    const days = daysSinceWorn(item, now);
    const span = days === null ? WORN.length : WORN.findIndex(([limit]) => days < limit);
    return { key: `worn-${span}`, label: days === null ? "Not worn yet" : WORN[span][1], order: span };
  };
  const groups = new Map<string, ItemGroup & { order: number | string }>();
  for (const item of items) {
    const { key, label, order } = place(item);
    const entry = groups.get(key) ?? { key, label, order, items: [] };
    entry.items.push(item);
    groups.set(key, entry);
  }
  return [...groups.values()]
    .sort((a, b) => (typeof a.order === "number" && typeof b.order === "number" ? a.order - b.order : String(a.order).localeCompare(String(b.order))))
    .map(({ key, label, items: inside }) => ({ key, label, items: inside }));
}

export type ShelfStats = { bottles: number; houses: number; ml: number | null; measured: number; wears: number; favorite: string | null; resting: number };

/** What the shelf adds up to, from what was recorded. */
export function shelfStats(owned: readonly CollectionItem[], now = Date.now()): ShelfStats {
  const measured = owned.filter((item) => item.remaining_ml !== null);
  const favorite = [...owned].sort((a, b) => (b.wear_count ?? 0) - (a.wear_count ?? 0))[0];
  return {
    bottles: owned.length,
    houses: new Set(owned.map((item) => item.fragrance.brand.id)).size,
    ml: measured.length ? measured.reduce((sum, item) => sum + (item.remaining_ml ?? 0), 0) : null,
    measured: measured.length,
    wears: owned.reduce((sum, item) => sum + (item.wear_count ?? 0), 0),
    favorite: favorite?.wear_count ? favorite.fragrance.name : null,
    resting: owned.filter((item) => isResting(item, now)).length,
  };
}
