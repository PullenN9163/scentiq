import { ACCORD_KEYS, ACCORD_LABELS } from "@/lib/accord";
import type { DiscoveryResult, FragranceSummary } from "@/types/api";

export type DiscoverMode = "balance" | "taste" | "explore" | "seasonal";
export type DiscoverFilters = {
  mode: DiscoverMode;
  season: string;
  family: string;
  gender: string;
  minimum_value: string;
  /** One house or one note, by its catalog slug. These browse the whole catalog, not the recommendations. */
  house?: string;
  note?: string;
  sort?: CatalogSort;
};
export type CatalogSort = "" | "popular" | "rating" | "name";
export type DiscoverView = { query: string; filters: DiscoverFilters };

export const SORT_CHOICES: { value: CatalogSort; label: string }[] = [
  { value: "popular", label: "Best known" },
  { value: "rating", label: "Highest rated" },
  { value: "name", label: "A to Z" },
];

export const MODES: { value: DiscoverMode; label: string; shortLabel: string }[] = [
  { value: "balance", label: "For You", shortLabel: "For You" },
  { value: "taste", label: "More of what I love", shortLabel: "Love" },
  { value: "explore", label: "Explore something new", shortLabel: "Explore" },
  { value: "seasonal", label: "For the season", shortLabel: "Season" },
];

export const FAMILY_CHOICES = ACCORD_KEYS.filter((key) => key !== "neutral").map((key) => ACCORD_LABELS[key]);
export const SEASON_CHOICES: [string, string][] = [["spring", "Spring"], ["summer", "Summer"], ["fall", "Fall"], ["winter", "Winter"]];
export const GENDER_CHOICES: [string, string][] = [["female", "Female"], ["male", "Male"], ["unisex", "Unisex"]];
export const VALUE_CHOICES: [string, string][] = [["3", "Value 3+"], ["4", "Value 4+"]];

export function toMode(value: string | null | undefined): DiscoverMode {
  return MODES.some((mode) => mode.value === value) ? (value as DiscoverMode) : "balance";
}

/** How many of the sheet filters are set (mode is not a filter). */
export function filterCount(filters: DiscoverFilters): number {
  return [filters.family, filters.season, filters.gender, filters.minimum_value].filter(Boolean).length;
}

/** The URL the existing page reads: q, mode, family, season, gender, minimum_value. */
export function discoverHref(query: string, filters: DiscoverFilters): string {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim().slice(0, 120));
  if (filters.mode !== "balance") params.set("mode", filters.mode);
  if (filters.family) params.set("family", filters.family);
  if (filters.season) params.set("season", filters.season);
  if (filters.gender) params.set("gender", filters.gender);
  if (filters.minimum_value) params.set("minimum_value", filters.minimum_value);
  if (filters.house) params.set("house", filters.house);
  if (filters.note) params.set("note", filters.note);
  if (filters.sort && filters.sort !== "popular") params.set("sort", filters.sort);
  return `/discover${params.size ? `?${params}` : ""}`;
}

/** The view an address names: the reverse of `discoverHref`. */
export function viewFromSearch(search: string): DiscoverView {
  const params = new URLSearchParams(search);
  const read = (key: string) => params.get(key) ?? "";
  const sort = SORT_CHOICES.find((choice) => choice.value === read("sort"))?.value ?? "";
  return {
    query: read("q").slice(0, 120),
    filters: { mode: toMode(read("mode")), family: read("family"), season: read("season"), gender: read("gender"), minimum_value: read("minimum_value"), house: read("house"), note: read("note"), sort },
  };
}

/** Whether a view searches the whole catalog rather than showing recommendations. */
export function browsesCatalog({ query, filters }: DiscoverView): boolean {
  return Boolean(query.trim() || filters.house || filters.note);
}

/** "pink-pepper" as "Pink pepper", until the catalog's own spelling arrives. */
export function slugWords(slug: string): string {
  const words = slug.replaceAll("-", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Notes the scoring keeps for itself, which mean little to a member. */
const WORKINGS = /%|signals|evidence|catalog (pick|category|details)|recorded preferences/i;

/**
 * The reason line for a result: its first reason written for people, or a
 * sentence built from taste match and collection expansion, in words, never
 * numbers.
 */
export function reasonFor(result: Pick<DiscoveryResult, "reasons" | "taste_match" | "collection_expansion">): string {
  const first = result.reasons?.find((reason) => reason.trim() && !WORKINGS.test(reason));
  if (first) return /[.!?]$/.test(first.trim()) ? first.trim() : `${first.trim()}.`;
  const taste = result.taste_match >= 0.7 ? "Close to what you love" : result.taste_match >= 0.4 ? "Near your usual taste" : "A step away from your usual taste";
  const expansion = result.collection_expansion >= 0.6 ? "adds something new to your shelf" : result.collection_expansion >= 0.3 ? "rounds out your shelf" : "sits close to what you already own";
  return `${taste}, and it ${expansion}.`;
}

/** "Led by vanilla, amber and warm spicy." from a fragrance's strongest accords. */
export function ledBy(fragrance: Pick<FragranceSummary, "top_accords">): string | null {
  const accords = (fragrance.top_accords ?? []).slice(0, 3).map((accord) => accord.toLowerCase());
  return accords.length ? `Led by ${new Intl.ListFormat("en-GB").format(accords)}.` : null;
}

/** How long it lasts, on the catalog's 0 to 10 scale. */
export function wearTime(fragrance: Pick<FragranceSummary, "longevity_score">): string | null {
  const score = fragrance.longevity_score;
  if (score === null || score === undefined) return null;
  return score >= 7 ? "Long lasting" : score >= 4.5 ? "Lasts a few hours" : "Light and brief";
}

const TRAILS = { intimate: "Stays close to skin", moderate: "Moderate trail", strong: "Strong trail" } as const;
export function trail(fragrance: Pick<FragranceSummary, "projection_level">): string | null {
  return fragrance.projection_level ? TRAILS[fragrance.projection_level] : null;
}

export function communityRating(fragrance: Pick<FragranceSummary, "rating_average" | "rating_count">): string | null {
  if (!fragrance.rating_average) return null;
  const count = fragrance.rating_count ?? 0;
  return `${fragrance.rating_average.toFixed(1)} of 5${count ? ` from ${count.toLocaleString("en-GB")} ratings` : ""}`;
}

/** Scores in words, for the fragrance sheet's "Why it suits you" line. */
export function suitsWords(result: Pick<DiscoveryResult, "taste_match" | "collection_expansion">): string[] {
  const words: string[] = [];
  if (result.taste_match >= 0.6) words.push("Fits your taste");
  if (result.collection_expansion >= 0.5) words.push("Adds something new");
  return words;
}

/** Fragrance detail link that keeps the Discover back link. */
export function detailHref(fragranceId: string, query?: string): string {
  const parameters = new URLSearchParams({ from: "discover" });
  if (query?.trim()) parameters.set("q", query.trim());
  return `/collection/${fragranceId}?${parameters.toString()}`;
}
