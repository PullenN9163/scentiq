import type { DiscoveryResult, DiscoveryShelves, FragranceSummary } from "@/types/api";

/**
 * What Discover last showed, kept in this tab for a few minutes. Coming back from another page then
 * shows the same list at once, so the browser can return to the same place in it.
 */
export type Page = { results: DiscoveryResult[]; matches: FragranceSummary[]; more: boolean };

const KEPT_MS = 5 * 60_000;
const pages = new Map<string, { at: number; page: Page }>();
let shelves: { at: number; value: DiscoveryShelves } | null = null;

const fresh = (at: number) => Date.now() - at < KEPT_MS;

export function recallPage(address: string): Page | null {
  const kept = pages.get(address);
  return kept && fresh(kept.at) ? kept.page : null;
}

export function rememberPage(address: string, page: Page) {
  // Growing a list keeps its first age, so it still expires.
  const kept = pages.get(address);
  pages.delete(address);
  pages.set(address, { at: kept && fresh(kept.at) ? kept.at : Date.now(), page });
  if (pages.size > 12) pages.delete(pages.keys().next().value!);
}

export function recallShelves(): DiscoveryShelves | null {
  return shelves && fresh(shelves.at) ? shelves.value : null;
}

export function rememberShelves(value: DiscoveryShelves) {
  shelves = { at: Date.now(), value };
}

/** After something that changes the recommendations, such as adding a bottle. */
export function forgetDiscover() {
  pages.clear();
  shelves = null;
}
